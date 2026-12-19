import { useEffect, useState } from "react";
import type { CollectionInfo, ModelInfo, QueryRequest } from "../api/contract";
import { ModelSelector } from "./ModelSelector";

interface Props {
  collections: CollectionInfo[];
  models: ModelInfo[];
  onSubmit: (req: QueryRequest) => void;
  disabled?: boolean;
  selectedCollection?: string;
}

const inRange = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max;

export function QueryForm({ collections, models, onSubmit, disabled = false, selectedCollection }: Props) {
  const [question, setQuestion] = useState("");
  const [collection, setCollection] = useState(collections[0]?.name ?? "");
  const [model, setModel] = useState("demo");
  const [topK, setTopK] = useState(4);
  const [threshold, setThreshold] = useState(0.25);
  const [temperature, setTemperature] = useState(0.2);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedCollection && collections.some((c) => c.name === selectedCollection)) setCollection(selectedCollection);
  }, [selectedCollection, collections]);

  const selected = collections.find((c) => c.name === collection) ?? collections[0];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    const err =
      collections.length === 0 || !selected ? "No hay colecciones: ingesta un documento primero."
      : !q ? "Escribe una pregunta."
      : q.length > 2000 ? "La pregunta supera los 2000 caracteres."
      : !Number.isInteger(topK) || !inRange(topK, 1, 20) ? "top_k debe ser un entero entre 1 y 20."
      : !inRange(threshold, 0, 1) ? "El umbral debe estar entre 0 y 1."
      : !inRange(temperature, 0, 2) ? "La temperatura debe estar entre 0 y 2."
      : !models.some((m) => m.id === model && m.status === "ready") ? "Modelo no disponible: elige un modelo listo."
      : null;
    setError(err);
    if (err) return;
    onSubmit({ question: q, collection: selected.name, model, top_k: topK, score_threshold: threshold, temperature });
  };

  return (
    <form className="query-form" onSubmit={handleSubmit} noValidate>
      <label>
        Colección
        <select value={selected?.name ?? ""} onChange={(e) => setCollection(e.target.value)}>
          {collections.map((c) => (
            <option key={c.name} value={c.name}>{`${c.name} (${c.count})`}</option>
          ))}
        </select>
      </label>
      {selected?.embedding_model === "fake" && (
        <p role="status" className="notice">
          Aviso: esta colección usa el embedder falso; solo una pregunta con el texto idéntico de un chunk supera el umbral.
        </p>
      )}
      <ModelSelector models={models} value={model} onChange={setModel} />
      <label>
        Pregunta
        <textarea value={question} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <label>
        top_k
        <input type="number" min={1} max={20} step={1} value={topK} onChange={(e) => setTopK(Number(e.target.value))} />
      </label>
      <label>
        Umbral de similitud
        <input type="number" min={0} max={1} step={0.05} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} />
      </label>
      <label>
        Temperatura
        <input type="number" min={0} max={2} step={0.1} value={temperature} onChange={(e) => setTemperature(Number(e.target.value))} />
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      <button type="submit" className="primary" disabled={disabled}>Consultar</button>
    </form>
  );
}
