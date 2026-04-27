"use client";

import { Badge, Box, Flex, Progress, Text } from "@radix-ui/themes";
import type { AgentRun, AgentState, PipelineState } from "@/lib/pipeline/types";

const STATE_COLOR: Record<
  AgentState,
  "gray" | "blue" | "green" | "amber" | "red"
> = {
  pending: "gray",
  running: "blue",
  done: "green",
  skipped: "amber",
  error: "red",
};

function formatMs(ms?: number): string {
  if (ms == null) return "";
  if (ms < 10) return `${ms.toFixed(2)} ms`;
  if (ms < 1000) return `${ms.toFixed(0)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function StateDot({ state }: { state: AgentState }) {
  const color = STATE_COLOR[state];
  return (
    <Box
      style={{
        width: 10,
        height: 10,
        borderRadius: "50%",
        background: `var(--${color}-9)`,
        animation:
          state === "running" ? "dlp-pulse 1.2s ease-in-out infinite" : "none",
        flexShrink: 0,
      }}
    />
  );
}

interface Props {
  state: PipelineState | null;
}

export function PipelinePanel({ state }: Props) {
  if (!state) {
    return (
      <Text size="2" color="gray">
        Click <strong>Scan</strong> to run the agents in order: source ingestion
        → OCR (if needed) → regex detector → PII classifier → merge & dedupe →
        redactor.
      </Text>
    );
  }
  return (
    <Flex direction="column" gap="2">
      {state.agents.map((a) => (
        <AgentRow key={a.id} agent={a} />
      ))}
    </Flex>
  );
}

/** Compact badge ("5/6") for use in a parent's header row. */
export function PipelineBadge({ state }: { state: PipelineState | null }) {
  if (!state) return null;
  const done = state.agents.filter((a) => a.state === "done").length;
  const errored = state.agents.some((a) => a.state === "error");
  return (
    <Text size="1" color={errored ? "red" : "gray"}>
      {done}/{state.agents.length}
    </Text>
  );
}

function AgentRow({ agent }: { agent: AgentRun }) {
  const tone = STATE_COLOR[agent.state];
  return (
    <Box
      style={{
        padding: "8px 10px",
        borderRadius: "var(--radius-2)",
        background: agent.state === "running" ? "var(--blue-a3)" : "transparent",
        border: "1px solid var(--gray-a4)",
      }}
    >
      <Flex justify="between" align="center" gap="2">
        <Flex gap="2" align="center" style={{ minWidth: 0, flex: 1 }}>
          <StateDot state={agent.state} />
          <Text size="2" weight="medium" style={{ flexShrink: 0 }}>
            {agent.label}
          </Text>
          {agent.message && (
            <Text
              size="1"
              color="gray"
              style={{
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {agent.message}
            </Text>
          )}
        </Flex>
        <Flex gap="2" align="center" style={{ flexShrink: 0 }}>
          {agent.durationMs != null && (
            <Text size="1" color="gray">
              {formatMs(agent.durationMs)}
            </Text>
          )}
          <Badge color={tone} variant="soft" size="1">
            {agent.state}
          </Badge>
        </Flex>
      </Flex>
      {agent.state === "running" && agent.progress != null && (
        <Box mt="2">
          <Progress value={agent.progress * 100} max={100} />
        </Box>
      )}
      {agent.summary && agent.state === "done" && (
        <Text size="1" color="gray" as="div" mt="1" ml="6">
          {agent.summary}
        </Text>
      )}
      {agent.error && (
        <Text size="1" color="red" as="div" mt="1" ml="6">
          {agent.error}
        </Text>
      )}
    </Box>
  );
}
