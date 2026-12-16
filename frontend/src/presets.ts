export const PRESETS = {
  equilibrado: { label: "Equilibrado", chunk_size: 500, chunk_overlap: 75 },
  alta_precision: { label: "Alta precisión", chunk_size: 400, chunk_overlap: 60 },
  documentos_largos: { label: "Documentos largos", chunk_size: 800, chunk_overlap: 120 },
} as const;

export type PresetKey = keyof typeof PRESETS;
