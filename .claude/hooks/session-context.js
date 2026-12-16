#!/usr/bin/env node
// SessionStart: añade al contexto la tarea activa (primer "- [ ]" de specs/tasks.md)
// para que el orquestador no tenga que releer todas las specs al arrancar.
const fs = require('fs');
const path = require('path');

const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const file = path.join(dir, 'specs', 'tasks.md');

if (!fs.existsSync(file)) {
  console.log('SDD: specs/tasks.md aún no existe. Primer paso: redactar la spec y las tareas de la Etapa 1.');
} else {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const done = lines.filter((l) => /^\s*[-*]\s*\[x\]/i.test(l)).length;
  const pending = lines.filter((l) => /^\s*[-*]\s*\[ \]/.test(l));
  console.log(
    pending.length
      ? `SDD: ${done} tareas cerradas, ${pending.length} pendientes. Tarea activa: ${pending[0].trim()}`
      : `SDD: todas las tareas de specs/tasks.md están cerradas (${done}).`
  );
}
