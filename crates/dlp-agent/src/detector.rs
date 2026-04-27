use serde::{Deserialize, Serialize};

use crate::names::person_name_valid;
use crate::rules::{
    luhn_valid, ssn_valid, CompiledRule, RuleSpec, Severity, Validator, BUILTIN_RULES,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Finding {
    pub rule_id: String,
    pub label: String,
    pub severity: Severity,
    pub start: usize,
    pub end: usize,
    pub matched: String,
    pub source: FindingSource,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FindingSource {
    Rule,
    Llm,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanReport {
    pub findings: Vec<Finding>,
    pub redacted: String,
}

pub struct Engine {
    rules: Vec<CompiledRule>,
}

impl Engine {
    pub fn with_builtin() -> Self {
        // Built-ins are vetted; a panic here means a regression to BUILTIN_RULES,
        // not user error. Catching it eagerly beats silently dropping a rule and
        // shipping with weakened detection.
        let rules = BUILTIN_RULES
            .iter()
            .cloned()
            .map(|spec| {
                CompiledRule::compile(spec.clone())
                    .unwrap_or_else(|e| panic!("built-in rule {} failed to compile: {}", spec.id, e))
            })
            .collect();
        Self { rules }
    }

    pub fn with_rules(specs: Vec<RuleSpec>) -> Result<Self, regex::Error> {
        let mut rules = Vec::with_capacity(specs.len());
        for spec in specs {
            rules.push(CompiledRule::compile(spec)?);
        }
        Ok(Self { rules })
    }

    pub fn extend(&mut self, specs: Vec<RuleSpec>) -> Result<(), regex::Error> {
        for spec in specs {
            self.rules.push(CompiledRule::compile(spec)?);
        }
        Ok(())
    }

    pub fn rule_specs(&self) -> Vec<RuleSpec> {
        self.rules.iter().map(|r| r.spec.clone()).collect()
    }

    pub fn scan(&self, text: &str) -> Vec<Finding> {
        let mut findings: Vec<Finding> = Vec::new();
        for rule in &self.rules {
            for m in rule.regex.find_iter(text) {
                let matched = m.as_str();
                if !passes_validator(rule.spec.validator, matched) {
                    continue;
                }
                findings.push(Finding {
                    rule_id: rule.spec.id.clone(),
                    label: rule.spec.label.clone(),
                    severity: rule.spec.severity,
                    start: m.start(),
                    end: m.end(),
                    matched: matched.to_string(),
                    source: FindingSource::Rule,
                });
            }
        }
        dedupe_overlaps(&mut findings);
        findings.sort_by_key(|f| (f.start, f.end));
        findings
    }

    pub fn redact(&self, text: &str, findings: &[Finding]) -> String {
        // Build redaction map keyed by rule id once.
        let redactions: std::collections::HashMap<&str, &str> = self
            .rules
            .iter()
            .filter_map(|r| {
                r.spec
                    .redact_with
                    .as_deref()
                    .map(|tag| (r.spec.id.as_str(), tag))
            })
            .collect();

        let mut sorted = findings.to_vec();
        sorted.sort_by_key(|f| f.start);

        let mut out = String::with_capacity(text.len());
        let mut cursor = 0usize;
        for f in &sorted {
            if f.start < cursor {
                continue; // already covered by a previous redaction
            }
            out.push_str(&text[cursor..f.start]);
            let tag = redactions
                .get(f.rule_id.as_str())
                .copied()
                .unwrap_or("[REDACTED]");
            out.push_str(tag);
            cursor = f.end;
        }
        if cursor < text.len() {
            out.push_str(&text[cursor..]);
        }
        out
    }
}

fn passes_validator(validator: Option<Validator>, matched: &str) -> bool {
    match validator {
        Some(Validator::Luhn) => luhn_valid(matched),
        Some(Validator::Ssn) => ssn_valid(matched),
        Some(Validator::PersonName) => person_name_valid(matched),
        Some(Validator::None) | None => true,
    }
}

/// Public wrapper over `dedupe_overlaps`. Used by `agent::scan` to re-dedupe
/// after merging findings from multiple LLM chunks (overlap regions can yield
/// the same entity twice).
pub fn dedupe_overlaps_pub(findings: &mut Vec<Finding>) {
    dedupe_overlaps(findings);
}

/// Drop overlapping findings.
///
/// Two-pass strategy:
///   1. Drop **exact duplicates** — same (start, end, rule_id). These come up
///      in chunked LLM scans where the same entity sits inside the overlap of
///      two adjacent chunks.
///   2. Drop **strict subsets**, with severity-aware direction:
///        * Wrapper is **lower** severity → drop the wrapper (greedy phone
///          regex around an SSN: keep the SSN).
///        * Wrapper is **equal or higher** severity → drop the inner finding
///          (labeled "Name: John Smith" subsumes the gazetteer match).
///      Partial overlaps stay — they often represent distinct entities.
fn dedupe_overlaps(findings: &mut Vec<Finding>) {
    // Pass 1: exact-duplicate drop.
    let mut seen: std::collections::HashSet<(usize, usize, String)> = std::collections::HashSet::new();
    findings.retain(|f| seen.insert((f.start, f.end, f.rule_id.clone())));

    // Pass 2: strict-subset + exact-span dedupe.
    let n = findings.len();
    let mut keep = vec![true; n];
    for i in 0..n {
        for j in 0..n {
            if i == j || !keep[i] || !keep[j] {
                continue;
            }
            let a = &findings[i];
            let b = &findings[j];
            let same_span = a.start == b.start && a.end == b.end;
            // When two rules match the exact same span (e.g. `email` and
            // `academic_email` both fire on `dnguyen@sfusd.edu`), keep the
            // higher-severity / more-specific rule. Process each pair only
            // once via i < j to keep the decision deterministic.
            if same_span && i < j {
                let ra = severity_rank(a.severity);
                let rb = severity_rank(b.severity);
                if ra > rb {
                    keep[j] = false;
                } else if ra < rb {
                    keep[i] = false;
                } else {
                    // True tie — drop the later index so output stays stable.
                    keep[j] = false;
                }
                continue;
            }
            let a_contains_b = a.start <= b.start && a.end >= b.end && !same_span;
            if !a_contains_b {
                continue;
            }
            if severity_rank(a.severity) < severity_rank(b.severity) {
                keep[i] = false;
            } else {
                keep[j] = false;
            }
        }
    }
    let mut idx = 0;
    findings.retain(|_| {
        let k = keep[idx];
        idx += 1;
        k
    });
}

fn severity_rank(s: Severity) -> u8 {
    match s {
        Severity::Low => 1,
        Severity::Medium => 2,
        Severity::High => 3,
        Severity::Critical => 4,
    }
}
