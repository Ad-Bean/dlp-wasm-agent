"use client";

// Lazy-load pdfjs-dist only on the client and only when the user actually drops
// a PDF — it's a ~1MB chunk we don't want on the initial bundle.

export async function extractPdfText(file: File): Promise<string> {
  const pdfjs: typeof import("pdfjs-dist") = await import("pdfjs-dist");

  // pdfjs-dist v4 ships an ESM worker. Resolve its URL via import.meta so the
  // bundler emits it as a static asset.
  const workerUrl = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const buf = await file.arrayBuffer();
  const doc = await pdfjs.getDocument({ data: buf }).promise;

  const parts: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((it) => ("str" in it ? (it as { str: string }).str : ""))
      .join(" ");
    parts.push(pageText);
  }
  await doc.destroy();
  return parts.join("\n\n");
}
