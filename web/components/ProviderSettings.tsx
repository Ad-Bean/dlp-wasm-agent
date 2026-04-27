"use client";

import {
  Box,
  Callout,
  Checkbox,
  Flex,
  Progress,
  Select,
  Separator,
  Switch,
  Text,
  TextArea,
  TextField,
} from "@radix-ui/themes";
import { useEffect, useState } from "react";
import { DLP_CATEGORIES } from "@/lib/prompt";
import type { LlmConfig, LlmProvider } from "@/lib/types";
import { isWebGpuAvailable, WEBLLM_MODELS } from "@/lib/webllm";

export interface ProviderState {
  enabled: boolean;
  config: LlmConfig;
  /** Selected DLP category ids — drive prompt construction. Empty = all. */
  categories: string[];
  /** Free-text user instructions, appended to the prompt. */
  customInstructions: string;
}

export interface WebLlmStatus {
  // 0..1 progress while the model is downloading / preparing; null when idle.
  progress: number | null;
  text: string;
  // Per-chunk progress shown while a multi-chunk scan is in flight.
  chunk?: { current: number; total: number };
}

interface Props {
  value: ProviderState;
  onChange: (next: ProviderState) => void;
  webllmStatus?: WebLlmStatus;
}

const PROVIDER_DEFAULTS: Record<
  LlmProvider,
  {
    model: string;
    baseUrl?: string;
    needsKey: boolean;
    label: string;
    isWebllm?: boolean;
  }
> = {
  openai: { model: "gpt-4o-mini", needsKey: true, label: "OpenAI" },
  anthropic: {
    model: "claude-haiku-4-5-20251001",
    needsKey: true,
    label: "Anthropic",
  },
  ollama: {
    model: "llama3.1",
    baseUrl: "http://localhost:11434",
    needsKey: false,
    label: "Ollama (local)",
  },
  openai_compatible: {
    model: "local-model",
    baseUrl: "http://localhost:8000",
    needsKey: false,
    label: "OpenAI-compatible (local)",
  },
  webllm: {
    model: "Qwen2-1.5B-Instruct-q4f16_1-MLC",
    needsKey: false,
    label: "Web-LLM (in-browser, WebGPU)",
    isWebllm: true,
  },
};

export function ProviderSettings({ value, onChange, webllmStatus }: Props) {
  const { enabled, config } = value;
  const def = PROVIDER_DEFAULTS[config.provider];
  const [webGpu, setWebGpu] = useState<boolean | null>(null);

  // navigator.gpu only exists client-side; defer the check until after mount.
  useEffect(() => {
    setWebGpu(isWebGpuAvailable());
  }, []);

  function patch(p: Partial<LlmConfig>) {
    onChange({ ...value, config: { ...config, ...p } });
  }

  function setProvider(provider: LlmProvider) {
    const d = PROVIDER_DEFAULTS[provider];
    onChange({
      ...value,
      config: {
        provider,
        model: d.model,
        base_url: d.baseUrl,
        api_key: config.api_key,
      },
    });
  }

  function toggleCategory(id: string, checked: boolean) {
    const next = checked
      ? [...value.categories, id]
      : value.categories.filter((c) => c !== id);
    onChange({ ...value, categories: next });
  }

  return (
    <Flex direction="column" gap="3">
      {/* Provider + Model are visible regardless of the on/off toggle so
          users can browse what's available — including Web-LLM — without
          having to enable LLM augmentation first. */}
      <Box>
        <Text size="1" color="gray" as="div" mb="1">
          Provider
        </Text>
        <Select.Root
          value={config.provider}
          onValueChange={(v) => setProvider(v as LlmProvider)}
        >
          <Select.Trigger style={{ width: "100%" }} />
          <Select.Content>
            {(Object.keys(PROVIDER_DEFAULTS) as LlmProvider[]).map((p) => (
              <Select.Item key={p} value={p}>
                {PROVIDER_DEFAULTS[p].label}
              </Select.Item>
            ))}
          </Select.Content>
        </Select.Root>
        <Text size="1" color="gray" as="div" mt="1">
          {def.isWebllm
            ? "Runs entirely in your browser via WebGPU — no API key, no network."
            : def.needsKey
              ? "Hosted provider — requires an API key."
              : "Local server — point at your own runtime."}
        </Text>
      </Box>

      <Box>
        <Text size="1" color="gray" as="div" mb="1">
          Model
        </Text>
        {def.isWebllm ? (
          <Select.Root
            value={config.model}
            onValueChange={(v) => patch({ model: v })}
          >
            <Select.Trigger style={{ width: "100%" }} />
            <Select.Content>
              {WEBLLM_MODELS.map((m) => (
                <Select.Item key={m.id} value={m.id}>
                  {m.label} (~{m.sizeMb} MB)
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        ) : (
          <TextField.Root
            value={config.model}
            onChange={(e) => patch({ model: e.target.value })}
            placeholder={def.model}
          />
        )}
      </Box>

      {/* Big, obvious on/off control — labeled with what it actually does. */}
      <Flex
        justify="between"
        align="center"
        gap="3"
        style={{
          padding: "10px 12px",
          borderRadius: "var(--radius-3)",
          background: enabled ? "var(--iris-a3)" : "var(--gray-a3)",
          border: "1px solid var(--gray-a4)",
        }}
      >
        <Flex direction="column" style={{ minWidth: 0 }}>
          <Text weight="medium">
            Run {PROVIDER_DEFAULTS[config.provider].label} on every scan
          </Text>
          <Text size="1" color="gray">
            Catches names, addresses, and prose-embedded entities regex
            misses. Toggle off to scan with regex rules only.
          </Text>
        </Flex>
        <Switch
          checked={enabled}
          onCheckedChange={(v) => onChange({ ...value, enabled: v })}
        />
      </Flex>

        {enabled && (
          <Flex direction="column" gap="3">
            {def.needsKey && (
              <Box>
                <Text size="1" color="gray" as="div" mb="1">
                  API key
                </Text>
                <TextField.Root
                  type="password"
                  value={config.api_key ?? ""}
                  onChange={(e) => patch({ api_key: e.target.value })}
                  placeholder="sk-..."
                />
                <Text size="1" color="gray" as="div" mt="1">
                  Stored in your browser&rsquo;s localStorage — never sent to a
                  server other than the provider you select.
                </Text>
              </Box>
            )}

            {!def.isWebllm && (
              <Box>
                <Text size="1" color="gray" as="div" mb="1">
                  Base URL{" "}
                  {def.baseUrl ? `(default: ${def.baseUrl})` : "(optional)"}
                </Text>
                <TextField.Root
                  value={config.base_url ?? ""}
                  onChange={(e) =>
                    patch({ base_url: e.target.value || undefined })
                  }
                  placeholder={def.baseUrl ?? ""}
                />
              </Box>
            )}

            {def.isWebllm && (
              <>
                {webGpu === false && (
                  <Callout.Root color="amber" size="1">
                    <Callout.Text>
                      WebGPU is unavailable in this browser. Use a recent
                      Chrome/Edge or Safari Tech Preview to run Web-LLM.
                    </Callout.Text>
                  </Callout.Root>
                )}
                {webllmStatus && webllmStatus.progress !== null && (
                  <Box>
                    <Text size="1" color="gray" as="div" mb="1">
                      {webllmStatus.text || "Loading model…"}
                    </Text>
                    <Progress value={webllmStatus.progress * 100} max={100} />
                  </Box>
                )}
                {webllmStatus?.chunk && (
                  <Box>
                    <Text size="1" color="gray" as="div" mb="1">
                      Scanning chunk {webllmStatus.chunk.current} of{" "}
                      {webllmStatus.chunk.total}
                    </Text>
                    <Progress
                      value={
                        (webllmStatus.chunk.current /
                          webllmStatus.chunk.total) *
                        100
                      }
                      max={100}
                    />
                  </Box>
                )}
                <Text size="1" color="gray">
                  First scan downloads the model (~350 MB – 2 GB) into the
                  browser cache. Subsequent runs are instant and fully offline.
                </Text>
              </>
            )}

            <Separator size="4" my="1" />

            <Box>
              <Text size="1" color="gray" as="div" mb="2">
                LLM rules — categories to look for ({value.categories.length === 0 ? "all" : `${value.categories.length} selected`})
              </Text>
              <Flex direction="column" gap="2">
                {DLP_CATEGORIES.map((cat) => (
                  <Text key={cat.id} as="label" size="2">
                    <Flex gap="2" align="center">
                      <Checkbox
                        checked={value.categories.includes(cat.id)}
                        onCheckedChange={(checked) =>
                          toggleCategory(cat.id, Boolean(checked))
                        }
                      />
                      {cat.label}
                    </Flex>
                  </Text>
                ))}
              </Flex>
              <Text size="1" color="gray" as="div" mt="2">
                Selecting none keeps the broad default prompt.
              </Text>
            </Box>

            <Box>
              <Text size="1" color="gray" as="div" mb="1">
                Custom instructions (optional)
              </Text>
              <TextArea
                rows={3}
                placeholder={
                  "e.g. Flag any reference to internal codenames \"Mercury\" or \"Echo\". Treat employee IDs starting with EMP- as critical."
                }
                value={value.customInstructions}
                onChange={(e) =>
                  onChange({ ...value, customInstructions: e.target.value })
                }
              />
            </Box>
          </Flex>
        )}
    </Flex>
  );
}
