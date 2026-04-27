// LLM-rule configuration: predefined DLP categories + free-text custom
// instructions. The DlpPanel builds a final system prompt from these and
// injects it via LlmConfig.system_prompt — both web-llm and the WASM-side
// providers (OpenAI/Anthropic/Ollama/OpenAI-compatible) honor that override.

export interface DlpCategory {
  id: string;
  label: string;
  /** Bullet appended to the prompt when this category is enabled. */
  bullet: string;
}

export const DLP_CATEGORIES: DlpCategory[] = [
  {
    id: "names",
    label: "Person names",
    bullet:
      "Person names — first/last name pairs, full names with honorifics, including uncommon or non-English names regex would miss.",
  },
  {
    id: "addresses",
    label: "Addresses",
    bullet:
      "Mailing/postal addresses, including international and unusual formats not caught by US-style street regexes.",
  },
  {
    id: "demographics",
    label: "Demographics",
    bullet:
      "Demographic identifiers: age, gender, ethnicity, religion, sexual orientation, marital status.",
  },
  {
    id: "medical",
    label: "Medical / health",
    bullet:
      "Medical conditions, diagnoses, medications, treatments, and care providers — including in narrative form.",
  },
  {
    id: "financial",
    label: "Financial in prose",
    bullet:
      "Financial details described in prose: salaries, balances, debts, transactions, account references not in standard formats.",
  },
  {
    id: "credentials",
    label: "Credentials in prose",
    bullet:
      "Passwords, secrets, keys, or tokens described in prose (e.g. \"the password is hunter2\") that don't match standard secret formats.",
  },
  {
    id: "internal",
    label: "Internal codenames",
    bullet:
      "Internal project names, product codenames, or classified labels (e.g. \"Project Mercury\", \"Operation Echo\").",
  },
  {
    id: "biometric",
    label: "Biometric",
    bullet:
      "Biometric identifiers: fingerprints, retinal scans, facial recognition data, voice prints.",
  },
];

const BASE_INTRO = `You are a data loss prevention (DLP) classifier.
Given a text snippet, identify any sensitive entities that are NOT typically caught by simple regex rules.`;

const ALL_CATEGORIES_BULLET =
  "Names, addresses, medical info, financial details, credentials in prose, internal codenames, demographics, biometric data, and similar prose-embedded sensitive content.";

const OUTPUT_RULES = `Respond with strict JSON only — no prose, no code fences:
{"findings":[{"label":"<entity type>","text":"<the exact substring from the input>","severity":"low|medium|high|critical","rule_id":"<short_snake_case_id>"}]}
If nothing is found, return {"findings":[]}.
Rules:
- "text" MUST be an exact substring of the input. Do not paraphrase.
- Do not flag entities that are obviously fictitious examples (e.g. john@example.com).
- Prefer fewer high-precision findings over many low-precision ones.`;

export interface PromptInputs {
  /** Selected category ids. Empty / undefined = scan for all categories. */
  categories?: string[];
  /** Free-text guidance, appended verbatim under "Additional instructions". */
  customInstructions?: string;
}

/**
 * Build the system prompt sent to the LLM. The prompt is the same shape for
 * every provider so behavior stays consistent across web-llm, OpenAI, etc.
 */
export function buildSystemPrompt(inputs: PromptInputs): string {
  const selected =
    inputs.categories && inputs.categories.length > 0
      ? DLP_CATEGORIES.filter((c) => inputs.categories!.includes(c.id))
      : [];

  const lookFor =
    selected.length > 0
      ? selected.map((c) => `- ${c.bullet}`).join("\n")
      : `- ${ALL_CATEGORIES_BULLET}`;

  const custom = inputs.customInstructions?.trim();
  const customBlock = custom
    ? `\n\nAdditional instructions:\n${custom}`
    : "";

  return `${BASE_INTRO}

Look for:
${lookFor}${customBlock}

${OUTPUT_RULES}`;
}
