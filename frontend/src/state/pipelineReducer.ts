import type {
  ChunkInfo,
  IngestEvent,
  ParsingPayload,
  VectorInfo,
} from "../api/contract";

export interface PipelineState {
  currentStage: "idle" | IngestEvent["stage"];
  progress: number;
  docId: string | null;
  document: ParsingPayload | null;
  chunks: ChunkInfo[];
  totalChunks: number;
  vectorsByChunk: Record<number, VectorInfo>;
  embedded: number;
  vectorDimensions: number | null;
  embeddingModel: string | null;
  stored: number;
  collectionCount: number | null;
  completed: boolean;
  skipped: boolean;
  reason: string | null;
  error: { code: string; message: string } | null;
}

export const initialPipelineState: PipelineState = {
  currentStage: "idle",
  progress: 0,
  docId: null,
  document: null,
  chunks: [],
  totalChunks: 0,
  vectorsByChunk: {},
  embedded: 0,
  vectorDimensions: null,
  embeddingModel: null,
  stored: 0,
  collectionCount: null,
  completed: false,
  skipped: false,
  reason: null,
  error: null,
};

export function pipelineReducer(state: PipelineState, e: IngestEvent): PipelineState {
  const base = { ...state, currentStage: e.stage, progress: e.progress, docId: e.doc_id };
  switch (e.stage) {
    case "parsing":
      return { ...base, document: e.payload };
    case "chunking":
      return { ...base, chunks: e.payload.chunks, totalChunks: e.payload.total_chunks };
    case "embedding": {
      const vectorsByChunk = { ...state.vectorsByChunk };
      e.payload.vectors.forEach((v) => (vectorsByChunk[v.chunk_index] = v));
      return {
        ...base,
        vectorsByChunk,
        embedded: e.payload.embedded,
        vectorDimensions: e.payload.vector_dimensions,
        embeddingModel: e.payload.embedding_model,
      };
    }
    case "storing":
      return { ...base, stored: e.payload.stored, collectionCount: e.payload.collection_count };
    case "completed":
      return {
        ...base,
        completed: true,
        skipped: e.payload.skipped,
        reason: e.payload.reason,
        collectionCount: e.payload.collection_count,
        totalChunks: e.payload.total_chunks,
        vectorDimensions: e.payload.vector_dimensions,
      };
    case "error":
      return { ...base, error: { code: e.payload.code, message: e.payload.message } };
  }
}
