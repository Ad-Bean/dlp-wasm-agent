"use client";

import { Badge, Card, Flex, Text } from "@radix-ui/themes";
import type { Finding, Severity } from "@/lib/types";

const sevColor: Record<Severity, "blue" | "amber" | "orange" | "red"> = {
  low: "blue",
  medium: "amber",
  high: "orange",
  critical: "red",
};

export function FindingsList({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) {
    return (
      <Card>
        <Text color="gray">No sensitive content detected.</Text>
      </Card>
    );
  }

  return (
    <Flex direction="column" gap="2">
      {findings.map((f, i) => (
        <Card key={`${f.start}-${f.end}-${f.rule_id}-${i}`}>
          <Flex justify="between" align="center" gap="3">
            <Flex direction="column" gap="1" style={{ minWidth: 0 }}>
              <Flex gap="2" align="center" wrap="wrap">
                <Text weight="medium">{f.label}</Text>
                <Badge color={sevColor[f.severity]} variant="soft">
                  {f.severity}
                </Badge>
                <Badge color={f.source === "llm" ? "purple" : "gray"} variant="soft">
                  {f.source}
                </Badge>
              </Flex>
              <Text
                size="1"
                color="gray"
                style={{
                  fontFamily: "ui-monospace, monospace",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {f.matched}
              </Text>
            </Flex>
            <Text size="1" color="gray">
              [{f.start}–{f.end}]
            </Text>
          </Flex>
        </Card>
      ))}
    </Flex>
  );
}
