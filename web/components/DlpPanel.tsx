"use client";

import {
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Flex,
  Grid,
  Heading,
  Select,
  Tabs,
  Text,
  TextArea,
} from "@radix-ui/themes";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePersistedState } from "@/lib/persisted";
import { buildSystemPrompt, DLP_CATEGORIES } from "@/lib/prompt";
import type {
  Finding,
  LlmConfig,
  LlmProvider,
  RuleSpec,
  ScanReport,
} from "@/lib/types";
import { redact } from "@/lib/wasm";
import { runPipeline } from "@/lib/pipeline/runner";
import type { PipelineState } from "@/lib/pipeline/types";
import { BenchmarkPanel } from "./BenchmarkPanel";
import { CollapsibleCard } from "./CollapsibleCard";
import { FindingsList } from "./FindingsList";
import { HighlightedText } from "./HighlightedText";
import { PdfDropzone } from "./PdfDropzone";
import { PipelineBadge, PipelinePanel } from "./PipelinePanel";
import { type ProviderState, type WebLlmStatus } from "./ProviderSettings";
import { SettingsCard } from "./SettingsCard";

const DEFAULT_PROVIDER: ProviderState = {
  enabled: false,
  config: {
    provider: "ollama",
    model: "llama3.1",
    base_url: "http://localhost:11434",
  },
  // Default to every category checked. The user can uncheck any to narrow
  // the LLM's focus; unchecking all falls back to a single broad bullet.
  categories: DLP_CATEGORIES.map((c) => c.id),
  customInstructions: "",
};

function providerLabel(p: LlmProvider): string {
  switch (p) {
    case "openai":
      return "OpenAI";
    case "anthropic":
      return "Anthropic";
    case "ollama":
      return "Ollama";
    case "openai_compatible":
      return "OpenAI-compatible";
    case "webllm":
      return "Web-LLM";
  }
}

/** Compact model name for the header pill — strips the MLC suffix and the
 * quantization tag from web-llm model ids, leaves hosted model names alone. */
function shortModelName(model: string): string {
  return model
    .replace(/-q[0-9a-z_]+-MLC$/i, "")
    .replace(/-Instruct$/i, "")
    .replace(/-/g, " ");
}

const SAMPLE_TEXT = `Hi team — please archive the following customer record:

Name: Maria Gonzalez
Email: maria.gonzalez+billing@acme-corp.com
Phone: +1 (415) 555-0142
SSN: 412-58-9931
Card on file: 4111 1111 1111 1111 (exp 09/29)
Notes: account locked after IP 203.0.113.42 was flagged. Internal API key sk-proj-abcd1234EFGHijklMNOPqrstUVWX is also rotated.
`;

export function DlpPanel() {
  const [text, setText] = useState(SAMPLE_TEXT);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Provider config, OCR mode, and custom rules persist across reloads via
  // localStorage. Text and the PDF file are intentionally NOT persisted —
  // they may contain sensitive content the user wouldn't expect to linger.
  const [provider, setProvider] = usePersistedState<ProviderState>(
    "dlp.provider",
    DEFAULT_PROVIDER,
  );
  const [ocrMode, setOcrMode] = usePersistedState<"auto" | "always" | "never">(
    "dlp.ocrMode",
    "auto",
  );
  const [customRules, setCustomRules] = usePersistedState<RuleSpec[]>(
    "dlp.customRules",
    [],
  );

  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [webllmStatus, setWebllmStatus] = useState<WebLlmStatus>({
    progress: null,
    text: "",
  });
  // The original PDF File ref — kept so the OCR agent can re-render pages
  // when the pdfjs text layer is sparse (scanned PDFs).
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pipelineState, setPipelineState] = useState<PipelineState | null>(
    null,
  );

  const findings: Finding[] = report?.findings ?? [];

  const counts = useMemo(() => {
    const acc = { low: 0, medium: 0, high: 0, critical: 0 };
    for (const f of findings) acc[f.severity]++;
    return acc;
  }, [findings]);

  const runScan = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      // Build the system prompt once from the user's category toggles +
      // custom instructions. Both web-llm and WASM-side providers honor
      // `LlmConfig.system_prompt`, so the same prompt drives every provider.
      const cfgWithPrompt: LlmConfig | undefined = provider.enabled
        ? {
            ...provider.config,
            system_prompt: buildSystemPrompt({
              categories: provider.categories,
              customInstructions: provider.customInstructions,
            }),
          }
        : undefined;

      const out = await runPipeline(
        pdfFile
          ? { kind: "pdf", file: pdfFile, preExtracted: text }
          : { kind: "text", text },
        {
          ocrMode: pdfFile ? ocrMode : "never",
          llmEnabled: provider.enabled,
          llmConfig: cfgWithPrompt,
          extraRules: customRules.length > 0 ? customRules : undefined,
          llmHooks: {
            onModelProgress: (p) =>
              setWebllmStatus((s) => ({
                ...s,
                progress: p.progress,
                text: p.text,
              })),
            onChunkProgress: (current, total) =>
              setWebllmStatus((s) => ({
                ...s,
                progress: null,
                text: "",
                chunk: { current, total },
              })),
          },
        },
        setPipelineState,
      );
      setWebllmStatus({ progress: null, text: "", chunk: undefined });
      // If OCR replaced the source text, reflect it in the textarea too.
      if (out.text !== text) setText(out.text);
      setReport({ findings: out.findings, redacted: out.redacted });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setWebllmStatus({ progress: null, text: "", chunk: undefined });
    } finally {
      setBusy(false);
    }
  }, [text, provider, pdfFile, ocrMode, customRules]);

  // Auto-scan on initial load so users see something useful immediately. We
  // intentionally don't auto-rescan on every keystroke — costs add up when LLM
  // is enabled. The user re-runs explicitly via the Scan button.
  useEffect(() => {
    void runScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function copyRedacted() {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.redacted);
    } catch {
      // ignored — clipboard may be unavailable in non-https contexts
    }
  }

  async function rebuildRedaction() {
    // If users tweak findings (future feature), let them recompute redaction
    // without re-running the LLM. For now this is a thin wrapper.
    if (!report) return;
    const redacted = await redact(text, report.findings, {});
    setReport({ ...report, redacted });
  }

  return (
    <Box>
      <Flex justify="between" align="center" mb="4" wrap="wrap" gap="3">
        <Flex direction="column">
          <Heading size="6">DLP WASM Agent</Heading>
          <Text size="2" color="gray">
            In-browser data loss prevention. Regex rules + optional LLM. Nothing
            leaves your machine unless you enable the LLM provider.
          </Text>
        </Flex>
        <Flex gap="2" wrap="wrap" align="center">
          <Badge color="blue" variant="soft">low {counts.low}</Badge>
          <Badge color="amber" variant="soft">medium {counts.medium}</Badge>
          <Badge color="orange" variant="soft">high {counts.high}</Badge>
          <Badge color="red" variant="soft">critical {counts.critical}</Badge>
          <Badge
            color={provider.enabled ? "iris" : "gray"}
            variant={provider.enabled ? "solid" : "soft"}
            size="2"
            title={
              provider.enabled
                ? `LLM augmentation enabled — ${providerLabel(provider.config.provider)} (${provider.config.model})`
                : "LLM augmentation is off — open Settings to enable"
            }
          >
            LLM:{" "}
            {provider.enabled
              ? `${providerLabel(provider.config.provider)} · ${shortModelName(provider.config.model)}`
              : "off"}
          </Badge>
          {customRules.length > 0 && (
            <Badge color="iris" variant="soft" size="2">
              {customRules.length} custom rule
              {customRules.length === 1 ? "" : "s"}
            </Badge>
          )}
        </Flex>
      </Flex>

      <Grid columns={{ initial: "1", md: "5" }} gap="4">
        <Box style={{ gridColumn: "span 3" }}>
          <Tabs.Root defaultValue="text">
            <Tabs.List>
              <Tabs.Trigger value="text">Text</Tabs.Trigger>
              <Tabs.Trigger value="pdf">PDF</Tabs.Trigger>
            </Tabs.List>
            <Box pt="3">
              <Tabs.Content value="text">
                <TextArea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={14}
                  placeholder="Paste text to scan…"
                  style={{ fontFamily: "ui-monospace, monospace" }}
                />
              </Tabs.Content>
              <Tabs.Content value="pdf">
                <Flex direction="column" gap="3">
                  <PdfDropzone
                    onText={(t, file) => {
                      setText(t);
                      setPdfFile(file);
                      setSourceLabel(file.name);
                    }}
                    onError={(msg) => setError(msg)}
                  />
                  {sourceLabel && (
                    <Flex justify="between" align="center" wrap="wrap" gap="2">
                      <Text size="1" color="gray">
                        Loaded from: {sourceLabel} (
                        {text.length.toLocaleString()} chars)
                      </Text>
                      <Flex gap="2" align="center">
                        <Text size="1" color="gray">
                          OCR
                        </Text>
                        <Select.Root
                          value={ocrMode}
                          onValueChange={(v) =>
                            setOcrMode(v as "auto" | "always" | "never")
                          }
                        >
                          <Select.Trigger />
                          <Select.Content>
                            <Select.Item value="auto">
                              Auto (when text is sparse)
                            </Select.Item>
                            <Select.Item value="always">Always</Select.Item>
                            <Select.Item value="never">Never</Select.Item>
                          </Select.Content>
                        </Select.Root>
                      </Flex>
                    </Flex>
                  )}
                  <TextArea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    rows={10}
                    placeholder="Extracted PDF text appears here…"
                    style={{ fontFamily: "ui-monospace, monospace" }}
                  />
                </Flex>
              </Tabs.Content>
            </Box>
          </Tabs.Root>

          <Flex gap="2" mt="3">
            <Button onClick={runScan} loading={busy} disabled={!text}>
              Scan
            </Button>
            <Button variant="soft" onClick={copyRedacted} disabled={!report}>
              Copy redacted
            </Button>
            <Button variant="ghost" onClick={rebuildRedaction} disabled={!report}>
              Rebuild redaction
            </Button>
          </Flex>

          {error && (
            <Callout.Root color="red" mt="3">
              <Callout.Text>{error}</Callout.Text>
            </Callout.Root>
          )}

          <Box mt="4">
            <Tabs.Root defaultValue="highlighted">
              <Tabs.List>
                <Tabs.Trigger value="highlighted">Highlighted</Tabs.Trigger>
                <Tabs.Trigger value="redacted">Redacted</Tabs.Trigger>
              </Tabs.List>
              <Box pt="3">
                <Tabs.Content value="highlighted">
                  <Card>
                    <HighlightedText text={text} findings={findings} />
                  </Card>
                </Tabs.Content>
                <Tabs.Content value="redacted">
                  <Card>
                    <pre className="dlp-highlighted">
                      {report?.redacted ?? ""}
                    </pre>
                  </Card>
                </Tabs.Content>
              </Box>
            </Tabs.Root>
          </Box>

          <Box mt="4">
            <BenchmarkPanel
              text={text}
              provider={provider}
              onWebLlmStatus={setWebllmStatus}
            />
          </Box>
        </Box>

        <Box style={{ gridColumn: "span 2" }}>
          <Flex direction="column" gap="3">
            <SettingsCard
              provider={provider}
              onProviderChange={setProvider}
              webllmStatus={webllmStatus}
              customRules={customRules}
              onCustomRulesChange={setCustomRules}
            />
            <CollapsibleCard
              title="Pipeline"
              badge={<PipelineBadge state={pipelineState} />}
            >
              <PipelinePanel state={pipelineState} />
            </CollapsibleCard>
            <CollapsibleCard
              title="Findings"
              badge={
                <Badge color="gray" variant="soft" size="1">
                  {findings.length}
                </Badge>
              }
              defaultOpen={findings.length > 0}
            >
              <FindingsList findings={findings} />
            </CollapsibleCard>
          </Flex>
        </Box>
      </Grid>
    </Box>
  );
}
