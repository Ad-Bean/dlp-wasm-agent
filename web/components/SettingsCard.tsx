"use client";

import { Box, Card, Flex, Heading, Tabs, Text } from "@radix-ui/themes";
import type { RuleSpec } from "@/lib/types";
import { CustomRulesEditor } from "./CustomRulesEditor";
import {
  ProviderSettings,
  type ProviderState,
  type WebLlmStatus,
} from "./ProviderSettings";

interface Props {
  provider: ProviderState;
  onProviderChange: (p: ProviderState) => void;
  webllmStatus?: WebLlmStatus;
  customRules: RuleSpec[];
  onCustomRulesChange: (rules: RuleSpec[]) => void;
}

/** Always-visible settings panel. Replaces the previous SettingsDialog so the
 * LLM provider + custom rules are reachable in one click — the user never has
 * to wonder where Web-LLM lives. */
export function SettingsCard({
  provider,
  onProviderChange,
  webllmStatus,
  customRules,
  onCustomRulesChange,
}: Props) {
  return (
    <Card>
      <Flex direction="column" gap="3">
        <Flex justify="between" align="center">
          <Heading size="3">Settings</Heading>
          <Text size="1" color="gray">
            saved locally
          </Text>
        </Flex>
        <Tabs.Root defaultValue="provider">
          <Tabs.List>
            <Tabs.Trigger value="provider">Provider</Tabs.Trigger>
            <Tabs.Trigger value="rules">
              Rules
              <Text size="1" color="gray" ml="1">
                ({customRules.length})
              </Text>
            </Tabs.Trigger>
          </Tabs.List>
          <Box pt="3">
            <Tabs.Content value="provider">
              <ProviderSettings
                value={provider}
                onChange={onProviderChange}
                webllmStatus={webllmStatus}
              />
            </Tabs.Content>
            <Tabs.Content value="rules">
              <CustomRulesEditor
                rules={customRules}
                onChange={onCustomRulesChange}
              />
            </Tabs.Content>
          </Box>
        </Tabs.Root>
      </Flex>
    </Card>
  );
}
