import type { ModelInfo } from "../api/contract";

interface Props {
  models: ModelInfo[];
  value: string;
  onChange: (id: string) => void;
}

const STATUS: Record<ModelInfo["status"], string> = {
  ready: "Listo",
  needs_api_key: "Requiere API key (.env)",
};

export function ModelSelector({ models, value, onChange }: Props) {
  return (
    <label>
      Modelo
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {models.map((m) => (
          <option key={m.id} value={m.id} disabled={m.status !== "ready"}>
            {`${m.label} — ${STATUS[m.status]}`}
          </option>
        ))}
      </select>
    </label>
  );
}
