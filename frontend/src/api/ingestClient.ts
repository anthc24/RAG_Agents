import type { IngestEvent, IngestParams } from "./contract";

export function parseSSE(chunk: string, buffer: string): { events: IngestEvent[]; rest: string } {
  const parts = (buffer + chunk).split("\n\n");
  const rest = parts.pop() ?? "";
  const events: IngestEvent[] = [];
  for (const p of parts) {
    const data = p.split("\n").find((l) => l.startsWith("data: "));
    if (data) events.push(JSON.parse(data.slice(6)) as IngestEvent);
  }
  return { events, rest };
}

export async function streamIngest(
  file: File,
  params: IngestParams,
  onEvent: (e: IngestEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const form = new FormData();
  form.append("file", file);
  form.append("chunk_size", String(params.chunk_size));
  form.append("chunk_overlap", String(params.chunk_overlap));
  form.append("embedding_model", params.embedding_model);
  form.append("collection_name", params.collection_name);
  form.append("separators", JSON.stringify(params.separators));
  form.append("text_cleaning", String(params.text_cleaning));

  const res = await fetch("/api/ingest", { method: "POST", body: form, signal });
  if (res.status !== 200) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {
      /* cuerpo no JSON */
    }
    throw { status: res.status, detail };
  }
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const { events, rest } = parseSSE(decoder.decode(value, { stream: true }), buffer);
    buffer = rest;
    events.forEach(onEvent);
  }
}
