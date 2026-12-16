import type { ChunkInfo, VectorInfo } from "../api/contract";

interface Props {
  chunk: ChunkInfo;
  prevChunk?: ChunkInfo | null;
  vector?: VectorInfo;
}

export function ChunkInspector({ chunk, prevChunk, vector }: Props) {
  const overlap = prevChunk ? prevChunk.end - chunk.start : 0;
  const n = Math.min(Math.max(overlap, 0), chunk.text.length);
  return (
    <section role="region" aria-label="Inspector de chunk" className="chunk-inspector">
      <h3>Chunk {chunk.index}</h3>
      <p className="chunk-text">
        {n > 0 && <mark>{chunk.text.slice(0, n)}</mark>}
        {chunk.text.slice(n)}
      </p>
      {vector && (
        <p className="chunk-vector">
          <code>[{vector.preview.map((x) => x.toFixed(3)).join(", ")}, …]</code>
          <span> norma: {vector.norm.toFixed(3)}</span>
        </p>
      )}
    </section>
  );
}
