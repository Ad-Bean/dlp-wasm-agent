"use client";

import {
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Flex,
  Heading,
  Table,
  Text,
} from "@radix-ui/themes";
import { useState } from "react";
import {
  benchmarkRegex,
  benchmarkWebllm,
  computeOverlap,
  formatMs,
  formatThroughput,
  type BenchResult,
  type OverlapStats,
} from "@/lib/benchmark";
import { buildSystemPrompt } from "@/lib/prompt";
import type { LlmConfig } from "@/lib/types";
import type { ProviderState, WebLlmStatus } from "./ProviderSettings";

interface Props {
  text: string;
  provider: ProviderState;
  onWebLlmStatus: (s: WebLlmStatus) => void;
}

export function BenchmarkPanel({ text, provider, onWebLlmStatus }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<BenchResult[]>([]);
  const [overlap, setOverlap] = useState<OverlapStats | null>(null);

  const webllmEligible =
    provider.enabled && provider.config.provider === "webllm";

  async function run() {
    if (!text) return;
    setBusy(true);
    setError(null);
    setResults([]);
    setOverlap(null);
    try {
      // Regex first — always runnable.
      const reg = await benchmarkRegex(text, 5);
      setResults([reg]);

      // Web-LLM only when the user has it picked. Hosted/local providers are
      // skipped on purpose: timing them here would either hit real APIs (cost)
      // or require fake servers (noise). The regex-vs-tiny-LLM gap is the
      // interesting comparison anyway.
      if (webllmEligible) {
        const cfg: LlmConfig = {
          ...provider.config,
          system_prompt: buildSystemPrompt({
            categories: provider.categories,
            customInstructions: provider.customInstructions,
          }),
        };
        const llm = await benchmarkWebllm(text, cfg, {
          onModelProgress: (p) =>
            onWebLlmStatus({ progress: p.progress, text: p.text }),
          onChunkProgress: (current, total) =>
            onWebLlmStatus({
              progress: null,
              text: "",
              chunk: { current, total },
            }),
        });
        onWebLlmStatus({ progress: null, text: "", chunk: undefined });
        setResults([reg, llm]);
        setOverlap(computeOverlap(reg.findings, llm.findings));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      onWebLlmStatus({ progress: null, text: "", chunk: undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Flex direction="column" gap="3">
        <Flex justify="between" align="center" wrap="wrap" gap="2">
          <Flex direction="column">
            <Heading size="3">Benchmark</Heading>
            <Text size="1" color="gray">
              Time both detectors on the current input ({text.length.toLocaleString()} chars).
              {webllmEligible
                ? " Regex runs 5×; Web-LLM runs once."
                : " Enable Web-LLM in the provider panel to compare against an in-browser model."}
            </Text>
          </Flex>
          <Button onClick={run} loading={busy} disabled={!text}>
            Run benchmark
          </Button>
        </Flex>

        {error && (
          <Callout.Root color="red" size="1">
            <Callout.Text>{error}</Callout.Text>
          </Callout.Root>
        )}

        {results.length > 0 && (
          <Box>
            <Table.Root size="1" variant="surface">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeaderCell>Method</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Time</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Throughput</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Findings</Table.ColumnHeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {results.map((r) => (
                  <Table.Row key={r.method}>
                    <Table.Cell>
                      <Text size="2" weight="medium">
                        {r.method}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>
                      <Flex direction="column">
                        <Text size="2">{formatMs(r.meanMs)}</Text>
                        {r.runs > 1 && (
                          <Text size="1" color="gray">
                            min {formatMs(r.minMs)} · max {formatMs(r.maxMs)}
                          </Text>
                        )}
                      </Flex>
                    </Table.Cell>
                    <Table.Cell>
                      <Text size="2">{formatThroughput(r.bytesPerSec)}</Text>
                    </Table.Cell>
                    <Table.Cell>
                      <Text size="2">{r.findings.length}</Text>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>

            {results.length > 1 && results[0] && results[1] && (
              <Text size="1" color="gray" as="div" mt="2">
                Web-LLM is{" "}
                <strong>
                  {(results[1].meanMs / results[0].meanMs).toFixed(0)}×
                </strong>{" "}
                slower per scan; regex throughput is{" "}
                <strong>
                  {(results[0].bytesPerSec / Math.max(1, results[1].bytesPerSec)).toFixed(0)}×
                </strong>{" "}
                higher. Web-LLM trade-off: prose-embedded entities regex can't see.
              </Text>
            )}
          </Box>
        )}

        {overlap && (
          <Flex gap="3" wrap="wrap">
            <Badge color="gray" variant="soft">
              Shared {overlap.shared.length}
            </Badge>
            <Badge color="green" variant="soft">
              Regex-only {overlap.regexOnly.length}
            </Badge>
            <Badge color="purple" variant="soft">
              LLM-only {overlap.llmOnly.length}
            </Badge>
          </Flex>
        )}

        {overlap &&
          (overlap.regexOnly.length > 0 || overlap.llmOnly.length > 0) && (
            <Box>
              <Text size="1" color="gray" as="div" mb="1">
                Differences
              </Text>
              <Flex direction="column" gap="1">
                {overlap.regexOnly.slice(0, 10).map((f, i) => (
                  <Text size="1" key={`r${i}`}>
                    <Badge color="green" size="1" variant="soft" mr="1">
                      regex
                    </Badge>
                    {f.label}: <code>{f.matched}</code>
                  </Text>
                ))}
                {overlap.llmOnly.slice(0, 10).map((f, i) => (
                  <Text size="1" key={`l${i}`}>
                    <Badge color="purple" size="1" variant="soft" mr="1">
                      llm
                    </Badge>
                    {f.label}: <code>{f.matched}</code>
                  </Text>
                ))}
              </Flex>
            </Box>
          )}

        {(() => {
          // Diagnostic when an LLM run produced 0 findings — surface the raw
          // model output so the user can tell whether it was a parse miss or
          // the model genuinely said "no entities."
          const llmResult = results.find((r) => r.rawSamples);
          if (!llmResult || llmResult.findings.length > 0) return null;
          const samples = llmResult.rawSamples ?? [];
          if (samples.length === 0) return null;
          const first = samples[0];
          return (
            <Callout.Root color="amber" size="1">
              <Callout.Text>
                Web-LLM returned 0 findings across {samples.length}{" "}
                chunk{samples.length === 1 ? "" : "s"}. This usually means the
                tiny model didn't produce parseable JSON. Try Qwen2 1.5B or a
                3B model — they follow the schema much more reliably.
              </Callout.Text>
              <Box mt="2">
                <Text size="1" color="gray" as="div" mb="1">
                  First chunk's raw output:
                </Text>
                <Box
                  style={{
                    background: "var(--gray-a3)",
                    padding: 8,
                    borderRadius: 4,
                    maxHeight: 120,
                    overflow: "auto",
                    fontFamily: "ui-monospace, monospace",
                    fontSize: 11,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {first.raw.slice(0, 800) || "(empty)"}
                  {first.raw.length > 800 ? "…" : ""}
                </Box>
              </Box>
            </Callout.Root>
          );
        })()}
      </Flex>
    </Card>
  );
}
