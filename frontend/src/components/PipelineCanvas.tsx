import { useState } from "react";
import { motion, MotionConfig } from "framer-motion";
import type { PipelineState } from "../state/pipelineReducer";
import { ChunkInspector } from "./ChunkInspector";

const NODES = [
  ["document", "Documento"],
  ["chunks", "Chunks"],
  ["embeddings", "Embeddings"],
  ["vectordb", "Base Vectorial"],
] as const;
const FAKE_NOTICE = "Embeddings simulados (hash, no semánticos): solo coincide el texto idéntico";

function activeIndex(s: PipelineState): number {
  switch (s.currentStage) {
    case "parsing": return 0;
    case "chunking": return 1;
    case "embedding": return 2;
    case "storing": return 3;
    case "completed": return NODES.length; // todos done, ninguno activo
    case "error": // el error no dice en qué etapa: se infiere de los datos ya recibidos
      return s.embeddingModel ? 2 : s.chunks.length ? 1 : s.document ? 0 : -1;
    default: return -1;
  }
}

export function PipelineCanvas({ state: s }: { state: PipelineState }) {
  const [open, setOpen] = useState<number | null>(null);
  const active = activeIndex(s);
  const chunk = s.chunks.find((c) => c.index === open);
  const waiting = s.chunks.length > 0 && !s.embeddingModel && !s.error && !s.completed;
  const d = s.document;

  return (
    <MotionConfig reducedMotion="user">
      <div className="pipeline-canvas">
        <ol className="pipeline-nodes">
          {NODES.map(([id, name], i) => {
            const status = i < active ? "done" : i === active ? "active" : "pending";
            return (
              <motion.li
                key={id}
                data-testid={`node-${id}`}
                data-status={status}
                aria-current={status === "active" ? "step" : undefined}
                aria-busy={id === "embeddings" && waiting ? true : undefined}
                animate={{ opacity: status === "pending" ? 0.5 : 1 }}
              >
                <strong>{name}</strong>
                {status === "done" && <span aria-hidden> ✓</span>}
                {id === "document" && d && (
                  <div>
                    <p>{d.filename} ({d.file_type})</p>
                    <p>{(d.size_bytes / 1024).toFixed(1)} KB</p>
                    {d.pages != null && <p>{d.pages} páginas</p>}
                    <p>{d.chars.toLocaleString("es-ES")} caracteres</p>
                  </div>
                )}
                {id === "chunks" && s.totalChunks > 0 && <p>{s.totalChunks} chunks</p>}
                {id === "embeddings" && (
                  <div>
                    {waiting && <p>Cargando modelo de embeddings…</p>}
                    {s.embeddingModel && (
                      <p>{s.embedded}/{s.totalChunks} · {s.vectorDimensions} dimensiones</p>
                    )}
                    {s.embeddingModel === "fake" && <p>{FAKE_NOTICE}</p>}
                  </div>
                )}
                {id === "vectordb" && s.stored > 0 && (
                  <p>{s.stored} guardados · {s.collectionCount} en la colección</p>
                )}
              </motion.li>
            );
          })}
        </ol>
        {s.skipped && <p className="notice">Documento ya indexado</p>}
        {s.error && <p role="alert" className="error">{s.error.message}</p>}
        <div className="chunk-cards">
          {s.chunks.map((c) => (
            <motion.button
              key={c.index}
              type="button"
              aria-label={`Chunk ${c.index}`}
              onClick={() => setOpen(c.index)}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
            >
              {c.text.slice(0, 40)}
            </motion.button>
          ))}
        </div>
        {chunk && (
          <>
            <ChunkInspector
              chunk={chunk}
              prevChunk={s.chunks.find((c) => c.index === chunk.index - 1)}
              vector={s.vectorsByChunk[chunk.index]}
            />
            <button type="button" onClick={() => setOpen(null)}>Cerrar inspector</button>
          </>
        )}
      </div>
    </MotionConfig>
  );
}
