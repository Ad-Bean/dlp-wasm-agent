"use client";

import { Box, Card, Flex, IconButton, Text } from "@radix-ui/themes";
import { useState } from "react";

interface Props {
  title: React.ReactNode;
  /** Optional small status badge shown next to the title (e.g. "5/6", "13"). */
  badge?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

/**
 * Lightweight collapsible card. Tapping anywhere on the header row toggles —
 * the explicit chevron button is for screen-reader / keyboard users. We keep
 * the body in the DOM only when open so heavy children (long finding lists,
 * pipeline rows) don't pay layout cost while collapsed.
 */
export function CollapsibleCard({
  title,
  badge,
  defaultOpen = true,
  children,
}: Props) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Card>
      <Flex
        justify="between"
        align="center"
        gap="2"
        onClick={() => setOpen((v) => !v)}
        style={{ cursor: "pointer", userSelect: "none" }}
      >
        <Flex gap="2" align="center" style={{ minWidth: 0 }}>
          <Text weight="medium" size="3">
            {title}
          </Text>
          {badge}
        </Flex>
        <IconButton
          variant="ghost"
          size="1"
          aria-label={open ? "Collapse" : "Expand"}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
        >
          <Text size="2">{open ? "▾" : "▸"}</Text>
        </IconButton>
      </Flex>
      {open && <Box mt="3">{children}</Box>}
    </Card>
  );
}
