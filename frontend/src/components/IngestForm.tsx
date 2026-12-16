import { useState } from "react";
import type { IngestParams } from "../api/contract";
import { PRESETS, type PresetKey } from "../presets";

const MAX_BYTES = 20 * 1024 * 1024;
const EXTS = [".pdf", ".txt", ".md"];

interface Props {
  onSubmit: (file: File, params: IngestParams) => void;
  disabled?: boolean;
}

export function IngestForm({ onSubmit, disabled = false }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [preset, setPreset] = useState<PresetKey>("equilibrado");
  const [size, setSize] = useState<number>(PRESETS.equilibrado.chunk_size);
  const [overlap, setOverlap] = useState<number>(PRESETS.equilibrado.chunk_overlap);
  const [model, setModel] = useState("all-MiniLM-L6-v2");
  const [collection, setCollection] = useState("default");
  const [separators, setSeparators] = useState(JSON.stringify(["\n\n", "\n", ". ", " ", ""]));
  const [cleaning, setCleaning] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const validate = (): { seps: string[] } | string => {
    if (!file) return "Selecciona un archivo.";
    if (!EXTS.some((e) => file.name.toLowerCase().endsWith(e))) return "Formato no admitido: usa .pdf, .txt o .md.";
    if (file.size > MAX_BYTES) return "El archivo supera los 20 MB.";
    if (!Number.isInteger(size) || size < 100 || size > 2000) return "El tamaño de chunk debe estar entre 100 y 2000.";
    if (!Number.isInteger(overlap) || overlap < 0 || overlap >= size) return "El solapamiento debe ser ≥ 0 y menor que el tamaño de chunk.";
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,61}[a-zA-Z0-9]$/.test(collection.trim()))
      return "Nombre de colección inválido: usa 3–63 caracteres (letras, números, ., _ o -), empezando y terminando por letra o número";
    let seps: unknown;
    try {
      seps = JSON.parse(separators);
    } catch {
      return "Los separadores no son un JSON válido.";
    }
    if (!Array.isArray(seps) || seps.length === 0 || !seps.every((s) => typeof s === "string"))
      return "Los separadores deben ser una lista no vacía de textos.";
    return { seps };
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = validate();
    if (typeof r === "string") return setError(r);
    setError(null);
    onSubmit(file!, {
      chunk_size: size,
      chunk_overlap: overlap,
      embedding_model: model,
      collection_name: collection.trim(),
      separators: r.seps,
      text_cleaning: cleaning,
    });
  };

  return (
    <form className="ingest-form" onSubmit={handleSubmit} noValidate>
      <label>
        Archivo
        <input type="file" accept=".pdf,.txt,.md" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <label>
        Preset
        <select
          value={preset}
          onChange={(e) => {
            const k = e.target.value as PresetKey;
            setPreset(k);
            setSize(PRESETS[k].chunk_size);
            setOverlap(PRESETS[k].chunk_overlap);
          }}
        >
          {(Object.keys(PRESETS) as PresetKey[]).map((k) => (
            <option key={k} value={k}>{PRESETS[k].label}</option>
          ))}
        </select>
      </label>
      <label>
        Tamaño de chunk
        <input type="number" value={size} onChange={(e) => setSize(Number(e.target.value))} />
      </label>
      <label>
        Solapamiento
        <input type="number" value={overlap} onChange={(e) => setOverlap(Number(e.target.value))} />
      </label>
      <label>
        Modelo de embeddings
        <select value={model} onChange={(e) => setModel(e.target.value)}>
          <option value="all-MiniLM-L6-v2">all-MiniLM-L6-v2</option>
          <option value="fake">fake (demo)</option>
        </select>
      </label>
      {model === "all-MiniLM-L6-v2" && size > 900 && (
        <p role="status" className="notice">Aviso: este modelo trunca a 256 tokens; el texto sobrante del chunk no se vectoriza.</p>
      )}
      <label>
        Colección
        <input type="text" value={collection} onChange={(e) => setCollection(e.target.value)} />
      </label>
      <details>
        <summary>Opciones avanzadas</summary>
        <label>
          Separadores (JSON)
          <input type="text" value={separators} onChange={(e) => setSeparators(e.target.value)} />
        </label>
        <label>
          <input type="checkbox" checked={cleaning} onChange={(e) => setCleaning(e.target.checked)} />
          Limpieza de texto
        </label>
      </details>
      {error && <p role="alert" className="error">{error}</p>}
      <button type="submit" className="primary" disabled={disabled}>Ingestar</button>
    </form>
  );
}
