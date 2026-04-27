mod agent;
mod chunking;
mod detector;
mod llm;
mod names;
mod rules;

use serde_wasm_bindgen::{from_value, to_value};
use wasm_bindgen::prelude::*;

use crate::agent::{Agent, ScanOptions};

#[wasm_bindgen(start)]
pub fn start() {
    #[cfg(feature = "console_panic")]
    console_error_panic_hook::set_once();
}

/// Scan text with regex rules only (synchronous, no network).
/// Returns Finding[] (see TS types).
#[wasm_bindgen(js_name = scanRules)]
pub fn scan_rules(text: &str, options: JsValue) -> Result<JsValue, JsValue> {
    let opts: ScanOptions = if options.is_undefined() || options.is_null() {
        ScanOptions::default()
    } else {
        from_value(options).map_err(|e| JsValue::from_str(&e.to_string()))?
    };
    let agent = Agent::new(&opts).map_err(|e| JsValue::from_str(&e))?;
    let findings = agent.scan_rules(text);
    to_value(&findings).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Full scan: regex + (optional) LLM augmentation. Returns ScanReport.
#[wasm_bindgen(js_name = scan)]
pub async fn scan(text: String, options: JsValue) -> Result<JsValue, JsValue> {
    let opts: ScanOptions = if options.is_undefined() || options.is_null() {
        ScanOptions::default()
    } else {
        from_value(options).map_err(|e| JsValue::from_str(&e.to_string()))?
    };
    let agent = Agent::new(&opts).map_err(|e| JsValue::from_str(&e))?;
    let report = agent.scan(&text, &opts).await.map_err(|e| JsValue::from_str(&e))?;
    to_value(&report).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Redact text given a precomputed Finding[] array.
#[wasm_bindgen(js_name = redact)]
pub fn redact(text: &str, findings: JsValue, options: JsValue) -> Result<String, JsValue> {
    let findings: Vec<crate::detector::Finding> =
        from_value(findings).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let opts: ScanOptions = if options.is_undefined() || options.is_null() {
        ScanOptions::default()
    } else {
        from_value(options).map_err(|e| JsValue::from_str(&e.to_string()))?
    };
    let agent = Agent::new(&opts).map_err(|e| JsValue::from_str(&e))?;
    Ok(agent.redact(text, &findings))
}

/// Split `text` into overlapping chunks. Used by the JS-side Web-LLM
/// orchestrator so it shares the same chunking + offset accounting as the
/// in-WASM scan path. Returns `[{ start: number, text: string }]`.
#[wasm_bindgen(js_name = chunkText)]
pub fn chunk_text_js(text: &str, chunk_chars: usize, overlap_chars: usize) -> Result<JsValue, JsValue> {
    let chunks = crate::chunking::chunk_text(text, chunk_chars, overlap_chars);
    to_value(&chunks).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// List the active rule specs (built-ins + any extras passed in options).
#[wasm_bindgen(js_name = listRules)]
pub fn list_rules(options: JsValue) -> Result<JsValue, JsValue> {
    let opts: ScanOptions = if options.is_undefined() || options.is_null() {
        ScanOptions::default()
    } else {
        from_value(options).map_err(|e| JsValue::from_str(&e.to_string()))?
    };
    let agent = Agent::new(&opts).map_err(|e| JsValue::from_str(&e))?;
    to_value(&agent.rule_specs()).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[cfg(test)]
mod tests {
    use crate::detector::Engine;
    use crate::rules::BUILTIN_RULES;

    #[test]
    fn all_builtin_rules_compile() {
        // Sanity: regex crate has no lookaround, so a regression slipping a
        // lookaround into BUILTIN_RULES would otherwise be caught only at runtime.
        for spec in BUILTIN_RULES.iter() {
            regex::Regex::new(&spec.pattern)
                .unwrap_or_else(|e| panic!("rule {}: {}", spec.id, e));
        }
    }

    #[test]
    fn detects_email_and_ssn() {
        let engine = Engine::with_builtin();
        let text = "Contact: jane.doe@example.com, SSN 123-45-6789.";
        let findings = engine.scan(text);
        let ids: Vec<_> = findings.iter().map(|f| f.rule_id.as_str()).collect();
        assert!(ids.contains(&"email"));
        assert!(ids.contains(&"ssn_us"));
    }

    #[test]
    fn luhn_filters_credit_cards() {
        let engine = Engine::with_builtin();
        // 4111 1111 1111 1111 is a known Luhn-valid test number
        let valid = engine.scan("Card: 4111 1111 1111 1111");
        assert!(valid.iter().any(|f| f.rule_id == "credit_card"));

        // Random 16-digit string that fails Luhn
        let invalid = engine.scan("Number: 1234 5678 9012 3456");
        assert!(!invalid.iter().any(|f| f.rule_id == "credit_card"));
    }

    #[test]
    fn redacts_with_tags() {
        let engine = Engine::with_builtin();
        let text = "email me at foo@bar.com please";
        let findings = engine.scan(text);
        let redacted = engine.redact(text, &findings);
        assert_eq!(redacted, "email me at [EMAIL] please");
    }

    #[test]
    fn detects_gazetteer_name_but_not_phrase() {
        let engine = Engine::with_builtin();
        let f1 = engine.scan("John Smith called.");
        assert!(f1.iter().any(|f| f.rule_id == "person_name"));
        // "Wall Street" is a two-capitalized-word phrase but not a name —
        // the gazetteer validator should reject it.
        let f2 = engine.scan("She works on Wall Street.");
        assert!(!f2.iter().any(|f| f.rule_id == "person_name"));
        // "United States" likewise.
        let f3 = engine.scan("Visiting the United States today.");
        assert!(!f3.iter().any(|f| f.rule_id == "person_name"));
    }

    #[test]
    fn labeled_name_wraps_and_drops_inner_match() {
        let engine = Engine::with_builtin();
        let findings = engine.scan("Patient: John Smith");
        let names: Vec<_> = findings
            .iter()
            .filter(|f| f.rule_id.starts_with("person_name"))
            .collect();
        // The labeled rule should win; the inner gazetteer match is a strict
        // subset so dedupe drops it.
        assert_eq!(names.len(), 1);
        assert_eq!(names[0].rule_id, "person_name_label");
    }

    #[test]
    fn detects_honorific_and_dob() {
        let engine = Engine::with_builtin();
        let findings = engine.scan("Dr. Maria Gomez (DOB: 04/12/1981) was admitted.");
        let ids: Vec<_> = findings.iter().map(|f| f.rule_id.as_str()).collect();
        assert!(ids.contains(&"person_name_honorific"));
        assert!(ids.contains(&"dob"));
    }

    #[test]
    fn detects_new_secrets() {
        let engine = Engine::with_builtin();
        // Synthetic fixtures shaped like the real things but obviously fake —
        // GitHub's secret scanner flags valid-looking samples even in tests.
        // Twilio fixture uses all `a`s so it doesn't also match the IBAN rule
        // (which needs `\d{2}` after the two-letter country code).
        let text = "slack=xoxb-1234567890-abcdefghijk stripe=sk_test_FAKEFAKEFAKEFAKEFAKEFAKEFAKE twilio=ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let ids: std::collections::HashSet<_> = engine
            .scan(text)
            .into_iter()
            .map(|f| f.rule_id)
            .collect();
        assert!(ids.contains("slack_token"));
        assert!(ids.contains("stripe_key"));
        assert!(ids.contains("twilio_sid"));
    }

    #[test]
    fn detects_more_service_tokens() {
        let engine = Engine::with_builtin();
        // Each token has the exact length the pattern expects (SG: 22 + 43,
        // npm: 36, telegram: 35, datadog: 32 hex). Off-by-one fails silently
        // because of the trailing word boundary in each regex.
        let text = concat!(
            "sg=SG.FAKEFAKEFAKEFAKEFAKEFA.FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAK ",
            "mg=key-0123456789abcdef0123456789abcdef ",
            "tel=1234567890:abcdefghij_klmnopqrstuvwxyzABCDEFGH ",
            "npm=npm_abcdefghijklmnopqrstuvwxyzABCDEF0123 ",
            "datadog_api_key=abcdefabcdefabcdefabcdefabcdefab"
        );
        let ids: std::collections::HashSet<_> = engine
            .scan(text)
            .into_iter()
            .map(|f| f.rule_id)
            .collect();
        for expected in &[
            "sendgrid_key",
            "mailgun_key",
            "telegram_token",
            "npm_token",
            "datadog_key",
        ] {
            assert!(ids.contains(*expected), "missing {}", expected);
        }
    }

    #[test]
    fn detects_international_pii() {
        let engine = Engine::with_builtin();
        // UK NIN, Singapore NRIC, India Aadhaar — all distinct shapes.
        let text = "NIN: AB 12 34 56 C, NRIC: S1234567A, Aadhaar: 1234 5678 9012";
        let ids: std::collections::HashSet<_> = engine
            .scan(text)
            .into_iter()
            .map(|f| f.rule_id)
            .collect();
        assert!(ids.contains("uk_nin"));
        assert!(ids.contains("sg_nric"));
        assert!(ids.contains("in_aadhaar"));
    }

    #[test]
    fn academic_email_wins_over_plain_email_on_same_span() {
        let engine = Engine::with_builtin();
        let findings = engine.scan("Send proof to dnguyen@sfusd.edu by Friday.");
        let email_hits: Vec<_> = findings
            .iter()
            .filter(|f| f.matched == "dnguyen@sfusd.edu")
            .collect();
        // Exactly one finding for the same-span pair — the higher-severity
        // academic_email survives, plain email is dropped.
        assert_eq!(email_hits.len(), 1, "got {:?}", email_hits);
        assert_eq!(email_hits[0].rule_id, "academic_email");
    }

    #[test]
    fn detects_school_district_and_grad_year() {
        let engine = Engine::with_builtin();
        let text = "Sherman Oaks Unified School District, Class of 2027.";
        let ids: std::collections::HashSet<_> = engine
            .scan(text)
            .into_iter()
            .map(|f| f.rule_id)
            .collect();
        assert!(ids.contains("school_district"));
        assert!(ids.contains("graduation_year"));
    }

    #[test]
    fn detects_school_names() {
        let engine = Engine::with_builtin();
        let cases = &[
            ("Stanford University was founded in 1885.", "school_name"),
            ("She attended Lincoln High School.", "school_name"),
            ("Massachusetts Institute of Technology", "school_name"),
            ("University of California, Berkeley", "school_name_of"),
            ("School: Brookfield Academy", "school_name_label"),
        ];
        for (text, expected) in cases {
            let ids: std::collections::HashSet<_> = engine
                .scan(text)
                .into_iter()
                .map(|f| f.rule_id)
                .collect();
            assert!(
                ids.contains(*expected),
                "{:?} did not yield {} (got {:?})",
                text,
                expected,
                ids
            );
        }

        // Negative: "Old School" / "Cooking School" should NOT match school_name —
        // bare "School" without a qualifier prefix isn't in the suffix list.
        let neg = engine.scan("Old School values and Cooking School fees.");
        assert!(!neg.iter().any(|f| f.rule_id == "school_name"));
    }

    #[test]
    fn detects_url_with_credentials_but_not_plain_url() {
        let engine = Engine::with_builtin();
        let with_creds = engine.scan("postgres://admin:s3cret@db.internal:5432/main");
        assert!(with_creds.iter().any(|f| f.rule_id == "url_with_credentials"));

        let plain = engine.scan("see https://example.com/docs for more");
        assert!(!plain.iter().any(|f| f.rule_id == "url_with_credentials"));
    }
}
