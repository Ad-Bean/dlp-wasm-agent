"use client";

import {
  Box,
  Button,
  Card,
  Flex,
  Select,
  Text,
  TextField,
} from "@radix-ui/themes";
import { useState } from "react";
import type { RuleSpec, Severity } from "@/lib/types";

interface Props {
  rules: RuleSpec[];
  onChange: (rules: RuleSpec[]) => void;
}

type ValidatorChoice = "none" | "luhn" | "ssn" | "person_name";

const EMPTY_DRAFT: {
  id: string;
  label: string;
  pattern: string;
  severity: Severity;
  validator: ValidatorChoice;
  redact_with: string;
} = {
  id: "",
  label: "",
  pattern: "",
  severity: "medium",
  validator: "none",
  redact_with: "",
};

export function CustomRulesEditor({ rules, onChange }: Props) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);

  function add() {
    if (!draft.id.trim() || !draft.pattern.trim()) {
      setError("Rule needs at least an id and a pattern.");
      return;
    }
    // JS regex syntax overlaps but isn't identical to Rust's `regex` crate
    // (no lookaround in Rust, slightly different escape rules). A successful
    // JS compile is a sanity check, not a guarantee — the WASM scan will
    // surface any Rust-specific compile error at run time.
    try {
      new RegExp(draft.pattern);
    } catch (e) {
      setError(`Invalid regex: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (rules.some((r) => r.id === draft.id)) {
      setError(`Duplicate rule id: ${draft.id}`);
      return;
    }
    setError(null);
    const spec: RuleSpec = {
      id: draft.id.trim(),
      label: draft.label.trim() || draft.id.trim(),
      pattern: draft.pattern,
      severity: draft.severity,
      validator: draft.validator === "none" ? null : draft.validator,
      redact_with: draft.redact_with.trim() || null,
    };
    onChange([...rules, spec]);
    setDraft(EMPTY_DRAFT);
  }

  function remove(id: string) {
    onChange(rules.filter((r) => r.id !== id));
    setError(null);
  }

  return (
    <Flex direction="column" gap="3">
      <Text size="2" color="gray">
        Custom rules run alongside the built-ins through the same regex
        engine, with the same dedupe + redact logic. Rust regex syntax (no
        lookaround); see <code>BUILTIN_RULES</code> in
        <code> rules.rs</code> for examples.
      </Text>

      {rules.length === 0 ? (
        <Card>
          <Text size="2" color="gray">
            No custom rules yet — add one below.
          </Text>
        </Card>
      ) : (
        <Flex direction="column" gap="2">
          {rules.map((r) => (
            <Card key={r.id}>
              <Flex justify="between" align="center" gap="2">
                <Flex
                  direction="column"
                  gap="1"
                  style={{ minWidth: 0, flex: 1 }}
                >
                  <Flex gap="2" align="center" wrap="wrap">
                    <Text size="2" weight="medium">
                      {r.label}
                    </Text>
                    <Text size="1" color="gray">
                      ({r.id}, {r.severity}
                      {r.validator && r.validator !== "none"
                        ? `, ${r.validator}`
                        : ""}
                      )
                    </Text>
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
                    {r.pattern}
                  </Text>
                </Flex>
                <Button
                  variant="ghost"
                  color="red"
                  size="1"
                  onClick={() => remove(r.id)}
                >
                  Remove
                </Button>
              </Flex>
            </Card>
          ))}
        </Flex>
      )}

      <Card>
        <Flex direction="column" gap="2">
          <Text size="2" weight="medium">
            Add rule
          </Text>
          <Box>
            <Text size="1" color="gray" as="div" mb="1">
              ID (snake_case, unique)
            </Text>
            <TextField.Root
              placeholder="internal_project_codename"
              value={draft.id}
              onChange={(e) => setDraft({ ...draft, id: e.target.value })}
            />
          </Box>
          <Box>
            <Text size="1" color="gray" as="div" mb="1">
              Display label
            </Text>
            <TextField.Root
              placeholder="Internal codename"
              value={draft.label}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            />
          </Box>
          <Box>
            <Text size="1" color="gray" as="div" mb="1">
              Pattern (Rust regex)
            </Text>
            <TextField.Root
              placeholder={"\\\\bProject\\\\s+(?:Mercury|Echo|Halo)\\\\b"}
              value={draft.pattern}
              onChange={(e) => setDraft({ ...draft, pattern: e.target.value })}
              style={{ fontFamily: "ui-monospace, monospace" }}
            />
          </Box>
          <Flex gap="2">
            <Box style={{ flex: 1 }}>
              <Text size="1" color="gray" as="div" mb="1">
                Severity
              </Text>
              <Select.Root
                value={draft.severity}
                onValueChange={(v) =>
                  setDraft({ ...draft, severity: v as Severity })
                }
              >
                <Select.Trigger style={{ width: "100%" }} />
                <Select.Content>
                  <Select.Item value="low">Low</Select.Item>
                  <Select.Item value="medium">Medium</Select.Item>
                  <Select.Item value="high">High</Select.Item>
                  <Select.Item value="critical">Critical</Select.Item>
                </Select.Content>
              </Select.Root>
            </Box>
            <Box style={{ flex: 1 }}>
              <Text size="1" color="gray" as="div" mb="1">
                Validator
              </Text>
              <Select.Root
                value={draft.validator}
                onValueChange={(v) =>
                  setDraft({ ...draft, validator: v as ValidatorChoice })
                }
              >
                <Select.Trigger style={{ width: "100%" }} />
                <Select.Content>
                  <Select.Item value="none">None</Select.Item>
                  <Select.Item value="luhn">Luhn (cards)</Select.Item>
                  <Select.Item value="ssn">SSN structural</Select.Item>
                  <Select.Item value="person_name">First-name gazetteer</Select.Item>
                </Select.Content>
              </Select.Root>
            </Box>
          </Flex>
          <Box>
            <Text size="1" color="gray" as="div" mb="1">
              Redaction tag (optional)
            </Text>
            <TextField.Root
              placeholder="[INTERNAL]"
              value={draft.redact_with}
              onChange={(e) =>
                setDraft({ ...draft, redact_with: e.target.value })
              }
            />
          </Box>
          {error && (
            <Text size="1" color="red">
              {error}
            </Text>
          )}
          <Flex gap="2">
            <Button onClick={add}>Add rule</Button>
            <Button
              variant="ghost"
              onClick={() => {
                setDraft(EMPTY_DRAFT);
                setError(null);
              }}
            >
              Reset form
            </Button>
          </Flex>
        </Flex>
      </Card>
    </Flex>
  );
}
