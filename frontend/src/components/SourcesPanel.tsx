import type { Hit } from "../api/contract";

interface Props {
  hits: Hit[];
  citations: number[];
  highlighted?: number;
  onSelect?: (rank: number) => void;
}

const pages = (h: Hit) =>
  h.page == null ? "" : h.page_end != null && h.page_end !== h.page ? `p. ${h.page}–${h.page_end}` : `p. ${h.page}`;

export function SourcesPanel({ hits, citations, highlighted, onSelect }: Props) {
  return (
    <ol className="sources">
      {hits.map((h) => (
        <li
          key={h.id}
          className="source"
          data-testid={`source-${h.rank}`}
          data-cited={citations.includes(h.rank) ? "true" : undefined}
          data-highlighted={highlighted === h.rank ? "true" : undefined}
          aria-current={highlighted === h.rank ? "true" : undefined}
          onClick={() => onSelect?.(h.rank)}
        >
          <div className="source-meta">
            <strong>{h.rank}</strong> · {h.filename} {pages(h)} · {h.score.toFixed(3)}
          </div>
          <p>{h.text}</p>
        </li>
      ))}
    </ol>
  );
}
