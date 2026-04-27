use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Low,
    Medium,
    High,
    Critical,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Validator {
    None,
    Luhn,
    Ssn,
    /// Validate "First Last" / "First Middle Last" by checking the first token
    /// against a gazetteer of common given names.
    PersonName,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuleSpec {
    pub id: String,
    pub label: String,
    pub pattern: String,
    pub severity: Severity,
    #[serde(default)]
    pub validator: Option<Validator>,
    #[serde(default)]
    pub redact_with: Option<String>,
}

pub struct CompiledRule {
    pub spec: RuleSpec,
    pub regex: Regex,
}

impl CompiledRule {
    pub fn compile(spec: RuleSpec) -> Result<Self, regex::Error> {
        let regex = Regex::new(&spec.pattern)?;
        Ok(Self { spec, regex })
    }
}

/// Built-in rule set. Patterns are intentionally conservative — DLP false negatives
/// are usually preferable to noisy false positives, especially when feeding results
/// back to a user-facing UI.
pub static BUILTIN_RULES: Lazy<Vec<RuleSpec>> = Lazy::new(|| {
    vec![
        RuleSpec {
            id: "email".into(),
            label: "Email address".into(),
            pattern: r"(?i)\b[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}\b".into(),
            severity: Severity::Low,
            validator: None,
            redact_with: Some("[EMAIL]".into()),
        },
        RuleSpec {
            id: "phone_e164".into(),
            label: "Phone number (E.164-like)".into(),
            pattern: r"(?x)
                (?:^|[^\d])
                (
                  \+?\d{1,3}[\s\-.]?
                  (?:\(\d{1,4}\)[\s\-.]?)?
                  \d{2,4}[\s\-.]?\d{2,4}[\s\-.]?\d{2,4}
                )
                (?:$|[^\d])
            ".into(),
            severity: Severity::Low,
            validator: None,
            redact_with: Some("[PHONE]".into()),
        },
        RuleSpec {
            // The Rust `regex` crate doesn't support lookaround, so we match the
            // basic 3-2-4 shape and rely on a code-side validator to weed out the
            // disallowed area-group-serial combinations (000/666/9xx etc).
            id: "ssn_us".into(),
            label: "US Social Security Number".into(),
            pattern: r"\b\d{3}-\d{2}-\d{4}\b".into(),
            severity: Severity::Critical,
            validator: Some(Validator::Ssn),
            redact_with: Some("[SSN]".into()),
        },
        RuleSpec {
            id: "credit_card".into(),
            label: "Credit card number".into(),
            // 13–19 digits, optionally separated by spaces or dashes.
            pattern: r"\b(?:\d[ \-]*?){13,19}\b".into(),
            severity: Severity::Critical,
            validator: Some(Validator::Luhn),
            redact_with: Some("[CARD]".into()),
        },
        RuleSpec {
            id: "ipv4".into(),
            label: "IPv4 address".into(),
            pattern: r"\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\b".into(),
            severity: Severity::Low,
            validator: None,
            redact_with: Some("[IPV4]".into()),
        },
        RuleSpec {
            id: "aws_access_key".into(),
            label: "AWS access key ID".into(),
            pattern: r"\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ASCA)[0-9A-Z]{16}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[AWS_ACCESS_KEY]".into()),
        },
        RuleSpec {
            id: "aws_secret_key".into(),
            label: "AWS secret access key (heuristic)".into(),
            // Heuristic — high-entropy 40-char base64-ish string near the term "secret".
            pattern: r#"(?i)aws[_\-\s]?secret[_\-\s]?(?:access[_\-\s]?)?key[^A-Za-z0-9/+=]{0,5}["']?([A-Za-z0-9/+=]{40})["']?"#.into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[AWS_SECRET_KEY]".into()),
        },
        RuleSpec {
            id: "google_api_key".into(),
            label: "Google API key".into(),
            pattern: r"\bAIza[0-9A-Za-z\-_]{35}\b".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[GOOGLE_API_KEY]".into()),
        },
        RuleSpec {
            id: "github_token".into(),
            label: "GitHub token".into(),
            pattern: r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[GITHUB_TOKEN]".into()),
        },
        RuleSpec {
            id: "openai_key".into(),
            label: "OpenAI API key".into(),
            pattern: r"\bsk-(?:proj-)?[A-Za-z0-9_\-]{20,}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[OPENAI_KEY]".into()),
        },
        RuleSpec {
            id: "anthropic_key".into(),
            label: "Anthropic API key".into(),
            pattern: r"\bsk-ant-[A-Za-z0-9_\-]{20,}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[ANTHROPIC_KEY]".into()),
        },
        RuleSpec {
            id: "jwt".into(),
            label: "JSON Web Token".into(),
            pattern: r"\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\b".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[JWT]".into()),
        },
        RuleSpec {
            id: "private_key_block".into(),
            label: "PEM private key".into(),
            pattern: r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[PRIVATE_KEY]".into()),
        },
        RuleSpec {
            id: "iban".into(),
            label: "IBAN".into(),
            pattern: r"\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[IBAN]".into()),
        },
        // ---- person names ----
        RuleSpec {
            // High-precision: explicit label like "Name: ..." / "Patient: ...".
            // Inter-word whitespace is restricted to space/tab so the match
            // doesn't bleed into the next line.
            id: "person_name_label".into(),
            label: "Labeled person name".into(),
            pattern: r"(?:Name|Full Name|First Name|Last Name|Patient|Customer|Client|Employee|Recipient|Sender)[ \t]*[:：][ \t]*[A-Z][A-Za-z'\-]{1,20}(?:[ \t]+[A-Z][A-Za-z'\-]{1,20}){1,2}".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[NAME]".into()),
        },
        RuleSpec {
            id: "person_name_honorific".into(),
            label: "Honorific person name".into(),
            pattern: r"\b(?:Mr|Mrs|Ms|Mx|Dr|Prof|Rev|Sir|Madam)\.?[ \t]+[A-Z][A-Za-z'\-]{1,20}(?:[ \t]+[A-Z][A-Za-z'\-]{1,20}){0,2}\b".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[NAME]".into()),
        },
        RuleSpec {
            // Broader, gazetteer-validated: "First Last" / "First Middle Last".
            // The validator filters out two-word title-case phrases that aren't
            // names ("Wall Street", "United States", "New York").
            id: "person_name".into(),
            label: "Person name".into(),
            pattern: r"\b[A-Z][a-z'\-]{1,20}(?:[ \t]+[A-Z][a-z'\-]{1,20}){1,2}\b".into(),
            severity: Severity::Medium,
            validator: Some(Validator::PersonName),
            redact_with: Some("[NAME]".into()),
        },
        // ---- additional PII ----
        RuleSpec {
            id: "dob".into(),
            label: "Date of birth".into(),
            pattern: r"(?i)\b(?:dob|date\s+of\s+birth|d\.o\.b\.?|born\s+on)\s*[:：]?\s*(?:\d{1,2}[/\-.\s]\d{1,2}[/\-.\s]\d{2,4}|\d{4}[/\-.\s]\d{1,2}[/\-.\s]\d{1,2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[DOB]".into()),
        },
        RuleSpec {
            id: "street_address_us".into(),
            label: "US street address".into(),
            pattern: r"\b\d{1,6}\s+(?:[A-Z][A-Za-z0-9'\.\-]*\s+){1,5}(?:Street|St|Avenue|Ave|Boulevard|Blvd|Road|Rd|Drive|Dr|Court|Ct|Lane|Ln|Way|Place|Pl|Square|Sq|Highway|Hwy|Parkway|Pkwy|Terrace|Ter)\.?\b".into(),
            severity: Severity::Medium,
            validator: None,
            redact_with: Some("[ADDRESS]".into()),
        },
        // ---- additional secrets / tokens ----
        RuleSpec {
            id: "slack_token".into(),
            label: "Slack token".into(),
            pattern: r"\bxox[baprs]-[0-9A-Za-z\-]{10,}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[SLACK_TOKEN]".into()),
        },
        RuleSpec {
            id: "stripe_key".into(),
            label: "Stripe key".into(),
            pattern: r"\b(?:sk|pk|rk)_(?:live|test)_[0-9a-zA-Z]{20,}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[STRIPE_KEY]".into()),
        },
        RuleSpec {
            id: "twilio_sid".into(),
            label: "Twilio SID".into(),
            pattern: r"\bAC[0-9a-f]{32}\b".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[TWILIO_SID]".into()),
        },
        // ---- network / crypto identifiers ----
        RuleSpec {
            id: "mac_address".into(),
            label: "MAC address".into(),
            pattern: r"\b(?:[0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}\b".into(),
            severity: Severity::Low,
            validator: None,
            redact_with: Some("[MAC]".into()),
        },
        RuleSpec {
            id: "ethereum_address".into(),
            label: "Ethereum address".into(),
            pattern: r"\b0x[a-fA-F0-9]{40}\b".into(),
            severity: Severity::Medium,
            validator: None,
            redact_with: Some("[ETH]".into()),
        },
        RuleSpec {
            id: "bitcoin_address".into(),
            label: "Bitcoin address".into(),
            pattern: r"\b(?:bc1[ac-hj-np-z02-9]{25,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})\b".into(),
            severity: Severity::Medium,
            validator: None,
            redact_with: Some("[BTC]".into()),
        },
        // ---- network ----
        RuleSpec {
            // IPv6 — full form, "::" compressed form, and IPv4-mapped form.
            // Restricted to plausible shapes to keep false-positives tolerable.
            id: "ipv6".into(),
            label: "IPv6 address".into(),
            pattern: r"(?:(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}:){1,7}:|(?:[0-9A-Fa-f]{1,4}:){1,6}:[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}:){1,5}(?::[0-9A-Fa-f]{1,4}){1,2}|(?:[0-9A-Fa-f]{1,4}:){1,4}(?::[0-9A-Fa-f]{1,4}){1,3}|(?:[0-9A-Fa-f]{1,4}:){1,3}(?::[0-9A-Fa-f]{1,4}){1,4}|(?:[0-9A-Fa-f]{1,4}:){1,2}(?::[0-9A-Fa-f]{1,4}){1,5}|[0-9A-Fa-f]{1,4}:(?:(?::[0-9A-Fa-f]{1,4}){1,6})|::(?:[0-9A-Fa-f]{1,4}:){0,6}[0-9A-Fa-f]{1,4})".into(),
            severity: Severity::Low,
            validator: None,
            redact_with: Some("[IPV6]".into()),
        },
        RuleSpec {
            // user:password embedded in a URL — almost always a secret leak.
            id: "url_with_credentials".into(),
            label: "URL with embedded credentials".into(),
            pattern: r"\b(?:https?|ftp|ssh|git|mongodb|postgres|postgresql|mysql|redis|amqp|kafka)://[^\s:@/]+:[^\s:@/]+@[^\s/]+".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[URL_WITH_CREDS]".into()),
        },
        // ---- international PII ----
        RuleSpec {
            id: "uk_nin".into(),
            label: "UK National Insurance Number".into(),
            pattern: r"\b[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[UK_NIN]".into()),
        },
        RuleSpec {
            // Canadian SIN. Same 3-3-3 shape as some phone numbers; the Luhn
            // validator rejects the noise.
            id: "ca_sin".into(),
            label: "Canadian SIN".into(),
            pattern: r"\b\d{3}[\s\-]\d{3}[\s\-]\d{3}\b".into(),
            severity: Severity::Critical,
            validator: Some(Validator::Luhn),
            redact_with: Some("[CA_SIN]".into()),
        },
        RuleSpec {
            // Aadhaar — label-only to avoid every 12-digit number.
            id: "in_aadhaar".into(),
            label: "Indian Aadhaar".into(),
            pattern: r"(?i)\b(?:aadhaar|aadhar|uid)\s*(?:number|no|#)?\s*[:#]?\s*\d{4}\s?\d{4}\s?\d{4}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[AADHAAR]".into()),
        },
        RuleSpec {
            id: "sg_nric".into(),
            label: "Singapore NRIC/FIN".into(),
            pattern: r"\b[STFGM]\d{7}[A-Z]\b".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[SG_NRIC]".into()),
        },
        // ---- documents / IDs (label-anchored for precision) ----
        RuleSpec {
            id: "vin".into(),
            label: "Vehicle Identification Number".into(),
            pattern: r"(?i)\bvin\s*(?:number|no|#)?\s*[:#]?\s*[A-HJ-NPR-Z0-9]{17}\b".into(),
            severity: Severity::Medium,
            validator: None,
            redact_with: Some("[VIN]".into()),
        },
        RuleSpec {
            id: "mrn".into(),
            label: "Medical record number".into(),
            pattern: r"(?i)\b(?:mrn|medical\s+record(?:\s+number)?)\s*(?:number|no|#)?\s*[:#]?\s*[A-Z0-9\-]{6,15}\b".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[MRN]".into()),
        },
        RuleSpec {
            id: "passport_us".into(),
            label: "Passport number".into(),
            pattern: r"(?i)\bpassport\s*(?:number|no|#)?\s*[:#]?\s*[A-Z0-9]{6,9}\b".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[PASSPORT]".into()),
        },
        RuleSpec {
            id: "drivers_license".into(),
            label: "Driver's license".into(),
            pattern: r"(?i)\b(?:driver'?s?\s+licen[sc]e|DL)\s*(?:number|no|#)?\s*[:#]?\s*[A-Z0-9\-]{5,15}\b".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[DRIVERS_LICENSE]".into()),
        },
        // ---- additional service tokens ----
        RuleSpec {
            id: "sendgrid_key".into(),
            label: "SendGrid API key".into(),
            pattern: r"\bSG\.[A-Za-z0-9_\-]{22}\.[A-Za-z0-9_\-]{43}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[SENDGRID_KEY]".into()),
        },
        RuleSpec {
            id: "mailgun_key".into(),
            label: "Mailgun API key".into(),
            pattern: r"\bkey-[a-z0-9]{32}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[MAILGUN_KEY]".into()),
        },
        RuleSpec {
            id: "discord_token".into(),
            label: "Discord token".into(),
            pattern: r"\b[MN][A-Za-z\d]{23}\.[\w\-]{6}\.[\w\-]{27,}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[DISCORD_TOKEN]".into()),
        },
        RuleSpec {
            // Telegram bot token: 8-10 digit bot id, ":", 35 base64 chars.
            id: "telegram_token".into(),
            label: "Telegram bot token".into(),
            pattern: r"\b\d{8,10}:[A-Za-z0-9_\-]{35}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[TELEGRAM_TOKEN]".into()),
        },
        RuleSpec {
            id: "npm_token".into(),
            label: "npm token".into(),
            pattern: r"\bnpm_[A-Za-z0-9]{36}\b".into(),
            severity: Severity::Critical,
            validator: None,
            redact_with: Some("[NPM_TOKEN]".into()),
        },
        RuleSpec {
            id: "datadog_key".into(),
            label: "Datadog API key".into(),
            pattern: r#"(?i)\bdatadog[_\-\s]?(?:api[_\-]?)?key\s*[:=]\s*["']?[a-f0-9]{32}["']?"#.into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[DATADOG_KEY]".into()),
        },
        // ---- educational institutions ----
        RuleSpec {
            // Suffix-style: "Stanford University", "Lincoln High School",
            // "Phoenix Academy", "Harvard Law School". The suffix list is
            // intentionally narrow (no bare "School") to avoid matching
            // phrases like "Old School" or "Cooking School".
            id: "school_name".into(),
            label: "School / university name".into(),
            pattern: r"\b(?:[A-Z][A-Za-z'\-&]*[ \t]+){1,5}(?:University|College|Academy|Institute|Polytechnic|Conservatory|Seminary|(?:High|Middle|Elementary|Primary|Secondary|Charter|Magnet|Boarding|Law|Medical|Business|Graduate|Nursing|Dental|Divinity|Engineering)[ \t]+School)\b".into(),
            severity: Severity::Medium,
            validator: None,
            redact_with: Some("[SCHOOL]".into()),
        },
        RuleSpec {
            // "of" style: "University of California, Berkeley",
            // "Massachusetts Institute of Technology" (matches both ways),
            // "School of Economics".
            id: "school_name_of".into(),
            label: "School / university name".into(),
            pattern: r"\b(?:University|College|Institute|Academy|School)[ \t]+of[ \t]+(?:the[ \t]+)?[A-Z][A-Za-z'\-&]*(?:[ \t]+(?:and[ \t]+|of[ \t]+|the[ \t]+)?[A-Z][A-Za-z'\-&]*){0,3}\b".into(),
            severity: Severity::Medium,
            validator: None,
            redact_with: Some("[SCHOOL]".into()),
        },
        RuleSpec {
            id: "school_name_label".into(),
            label: "Labeled school / university name".into(),
            pattern: r"(?i)\b(?:school|university|college|alma\s+mater|institution)[ \t]*[:：][ \t]*[A-Z][A-Za-z'\-&]*(?:[ \t]+[A-Z][A-Za-z'\-&]*){0,5}".into(),
            severity: Severity::High,
            validator: None,
            redact_with: Some("[SCHOOL]".into()),
        },
        RuleSpec {
            // K-12 districts: "<Words> Unified School District", "<Words> ISD".
            id: "school_district".into(),
            label: "School district".into(),
            pattern: r"\b(?:[A-Z][A-Za-z'\-&]*[ \t]+){1,5}(?:Unified[ \t]+School[ \t]+District|Independent[ \t]+School[ \t]+District|School[ \t]+District|ISD)\b".into(),
            severity: Severity::Medium,
            validator: None,
            redact_with: Some("[SCHOOL_DISTRICT]".into()),
        },
        RuleSpec {
            // .edu / .ac.* emails are a strong proxy for academic affiliation.
            // Severity is Medium (vs Low for generic email) so dedupe will
            // prefer this label when both rules match the same span.
            id: "academic_email".into(),
            label: "Academic email".into(),
            pattern: r"(?i)\b[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.(?:edu|ac\.[a-z]{2,3}|edu\.[a-z]{2,3})\b".into(),
            severity: Severity::Medium,
            validator: None,
            redact_with: Some("[ACADEMIC_EMAIL]".into()),
        },
        RuleSpec {
            // "Class of 1998" / "Class of 2027" — student / alumni references.
            id: "graduation_year".into(),
            label: "Graduation year".into(),
            pattern: r"\bClass[ \t]+of[ \t]+(?:19|20)\d{2}\b".into(),
            severity: Severity::Low,
            validator: None,
            redact_with: Some("[GRAD_YEAR]".into()),
        },
    ]
});

/// US SSN structural validator. The pattern matcher only enforces the 3-2-4 shape
/// because Rust's regex crate has no lookaround; we encode the SSA's invalid-block
/// rules here.
pub fn ssn_valid(s: &str) -> bool {
    let digits: Vec<char> = s.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() != 9 {
        return false;
    }
    let area: String = digits[0..3].iter().collect();
    let group: String = digits[3..5].iter().collect();
    let serial: String = digits[5..9].iter().collect();
    if area == "000" || area == "666" || area.starts_with('9') {
        return false;
    }
    if group == "00" {
        return false;
    }
    if serial == "0000" {
        return false;
    }
    true
}

/// Luhn checksum, used to weed out credit-card false positives.
pub fn luhn_valid(digits_only: &str) -> bool {
    let len = digits_only.chars().filter(|c| c.is_ascii_digit()).count();
    if !(13..=19).contains(&len) {
        return false;
    }
    let mut sum = 0u32;
    let mut alt = false;
    for ch in digits_only.chars().rev() {
        if let Some(d) = ch.to_digit(10) {
            let mut v = d;
            if alt {
                v *= 2;
                if v > 9 {
                    v -= 9;
                }
            }
            sum += v;
            alt = !alt;
        }
    }
    sum % 10 == 0
}
