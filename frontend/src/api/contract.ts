export interface IngestParams {
  chunk_size: number;
  chunk_overlap: number;
  embedding_model: string;
  collection_name: string;
  separators: string[];
  text_cleaning: boolean;
}

export interface ChunkInfo {
  index: number;
  text: string;
  start: number;
  end: number;
  page: number | null;
  page_end: number | null;
}

export interface VectorInfo {
  chunk_index: number;
  preview: number[];
  norm: number;
}

export interface ParsingPayload {
  filename: string;
  file_type: string;
  size_bytes: number;
  pages: number | null;
  chars: number;
  collection: string;
}
export interface ChunkingPayload {
  total_chunks: number;
  chunk_size: number;
  chunk_overlap: number;
  chunks: ChunkInfo[];
}
export interface EmbeddingPayload {
  batch_index: number;
  batch_size: number;
  embedded: number;
  total_chunks: number;
  embedding_model: string;
  vector_dimensions: number;
  vectors: VectorInfo[];
}
export interface StoringPayload {
  stored: number;
  total_chunks: number;
  collection: string;
  collection_count: number;
}
export interface CompletedPayload {
  doc_id: string;
  total_chunks: number;
  vector_dimensions: number;
  collection: string;
  collection_count: number;
  skipped: boolean;
  reason: string | null;
  existing_filename?: string;
}
export interface ErrorPayload {
  code: "no_extractable_text" | "too_many_chunks" | "internal_error";
  message: string;
}

interface Env<S extends string, P> {
  stage: S;
  progress: number;
  doc_id: string;
  payload: P;
}

export type IngestEvent =
  | Env<"parsing", ParsingPayload>
  | Env<"chunking", ChunkingPayload>
  | Env<"embedding", EmbeddingPayload>
  | Env<"storing", StoringPayload>
  | Env<"completed", CompletedPayload>
  | Env<"error", ErrorPayload>;
