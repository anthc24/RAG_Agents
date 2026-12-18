import type { IngestEvent, IngestParams } from "./contract";

export function parseSSE<T = IngestEvent>(chunk: string, buffer: string): { events: T[]; rest: string } {
  const parts = (buffer + chunk).split("\n\n");
  const rest = parts.pop() ?? "";
  const events: T[] = [];
  for (const p of parts) {
    const data = p.split("\n").find((l) => l.startsWith("data: "));
    if (data) events.push(JSON.parse(data.slice(6)) as T);
  }
  return { events, rest };
}

export async function ensureOk(res: Response): Promise<void> {
  if (res.status === 200) return;
  let detail = res.statusText;
  try {
    detail = (await res.clone().json()).detail ?? detail;
  } catch {
    /* cuerpo no JSON */
  }
  throw { status: res.status, detail };
}

export async function streamSSE<T>(url: string, init: RequestInit, onEvent: (e: T) => void): Promise<void> {
  const res = await fetch(url, init);
  await ensureOk(res);
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const { events, rest } = parseSSE<T>(decoder.decode(value, { stream: true }), buffer);
    buffer = rest;
    events.forEach(onEvent);
  }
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

  await streamSSE<IngestEvent>("/api/ingest", { method: "POST", body: form, signal }, onEvent);
}
