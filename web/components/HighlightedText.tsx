"use client";

import { Tooltip } from "@radix-ui/themes";
import type { Finding } from "@/lib/types";

interface Props {
  text: string;
  findings: Finding[];
}

// Render `text` with each finding wrapped in a <mark> styled by severity. We
// rely on the WASM layer to return findings sorted by start offset and free of
// nested overlaps — see Engine::scan / dedupe_overlaps in detector.rs. If two
// findings still happen to overlap, we keep the first and drop the second
// rather than corrupting the output.
export function HighlightedText({ text, findings }: Props) {
  const sorted = [...findings].sort((a, b) => a.start - b.start);
  const out: React.ReactNode[] = [];
  let cursor = 0;

  for (const f of sorted) {
    if (f.start < cursor) continue; // skip overlapping
    if (f.start > cursor) out.push(text.slice(cursor, f.start));
    out.push(
      <Tooltip
        key={`${f.start}-${f.end}-${f.rule_id}`}
        content={`${f.label} • ${f.severity} • ${f.source}`}
      >
        <mark className={`dlp-mark dlp-sev-${f.severity}`}>
          {text.slice(f.start, f.end)}
        </mark>
      </Tooltip>,
    );
    cursor = f.end;
  }
  if (cursor < text.length) out.push(text.slice(cursor));

  return <pre className="dlp-highlighted">{out}</pre>;
}
