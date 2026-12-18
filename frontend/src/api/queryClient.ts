import type { CollectionInfo, ModelInfo, QueryEvent, QueryRequest } from "./contract";
import { ensureOk, streamSSE } from "./ingestClient";

export function streamQuery(body: QueryRequest, onEvent: (e: QueryEvent) => void, signal?: AbortSignal): Promise<void> {
  return streamSSE<QueryEvent>(
    "/api/query",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal },
    onEvent,
  );
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  await ensureOk(res);
  return res.json() as Promise<T>;
}

export const fetchModels = () => getJson<ModelInfo[]>("/api/models");
export const fetchCollections = () => getJson<CollectionInfo[]>("/api/collections");
