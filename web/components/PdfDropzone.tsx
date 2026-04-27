"use client";

import { Box, Button, Flex, Text } from "@radix-ui/themes";
import { useRef, useState } from "react";
import { extractPdfText } from "@/lib/pdf";

interface Props {
  onText: (text: string, file: File) => void;
  onError: (msg: string) => void;
}

export function PdfDropzone({ onText, onError }: Props) {
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleFile(file: File) {
    setBusy(true);
    try {
      const text = await extractPdfText(file);
      // Pass the File alongside extracted text — the pipeline keeps it so the
      // OCR agent can re-render pages if the text layer is sparse.
      onText(text, file);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files[0];
        if (file && file.type === "application/pdf") {
          void handleFile(file);
        } else if (file) {
          onError("Only PDF files are supported here.");
        }
      }}
      style={{
        border: `2px dashed var(--gray-${dragOver ? "8" : "5"})`,
        borderRadius: "var(--radius-3)",
        padding: "16px",
        background: dragOver ? "var(--gray-a3)" : "transparent",
        transition: "all 120ms ease",
      }}
    >
      <Flex direction="column" gap="2" align="center">
        <Text size="2" weight="medium">
          Drop a PDF here
        </Text>
        <Text size="1" color="gray">
          or
        </Text>
        <Button
          variant="soft"
          loading={busy}
          onClick={() => inputRef.current?.click()}
        >
          Choose PDF
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = "";
          }}
        />
        <Text size="1" color="gray">
          Text is extracted entirely in your browser.
        </Text>
      </Flex>
    </Box>
  );
}
