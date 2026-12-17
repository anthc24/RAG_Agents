#!/usr/bin/env node
// PreToolUse (Edit|Write|NotebookEdit|Bash): impone las fronteras de cada agente SDD.
// Claude Code envía agent_type cuando la herramienta la usa un subagente o la sesión
// principal arrancada con un agente (settings "agent"). Sin agent_type no se restringe nada.
// Salida con código 2 = bloquear; el mensaje de stderr se le devuelve al agente.
const path = require('path');

const WRITE_SCOPES = {
  orchestrator: [/^specs\//],
  'implementer-backend': [/^backend\//, /^\.env\.example$/],
  'implementer-frontend': [/^frontend\//],
  tester: [
    /^backend\/tests\//,
    /^frontend\/.*\.(test|spec)\.[jt]sx?$/,
    /^frontend\/e2e\//,
    /^frontend\/playwright\.config\.[jt]s$/,
    /^tmp\/e2e-screenshots\//,
  ],
  explorer: [],
  reviewer: [],
  'rag-pipeline-reviewer': [],
};

// TDD: los tests son solo del tester; los implementadores no pueden tocarlos.
const WRITE_DENY = {
  'implementer-backend': [/^backend\/tests\//],
  'implementer-frontend': [/\.(test|spec)\.[jt]sx?$/, /^frontend\/e2e\//, /^frontend\/playwright\.config\.[jt]s$/],
};

// Bash permitido por agente; los implementadores y el tester ejecutan libremente.
const READ_ONLY_GIT = /^\s*git\s+(status|diff|log|show)\b[^;&|<>`$]*$/;
const BASH_RULES = {
  reviewer: READ_ONLY_GIT,
  'rag-pipeline-reviewer': READ_ONLY_GIT,
  // shortcut: admite < > porque el mensaje de commit lleva "<noreply@...>"; una redirección
  // "git log > f" pasaría. Si molesta, parsear el comando en vez de usar regex.
  orchestrator: /^\s*git\s+(status|diff|log|show|add|commit)\b(?![^]*(;|&&|\|\||\||`|\$\())[^]*$/,
};

function decide(input, projectDir) {
  const agent = input.agent_type;
  if (!agent || !(agent in WRITE_SCOPES)) return null;
  const tool = input.tool_name;
  const ti = input.tool_input || {};

  if (tool === 'Bash') {
    const rule = BASH_RULES[agent];
    if (rule && !rule.test(ti.command || '')) {
      return `El agente "${agent}" solo puede ejecutar comandos git permitidos (uno por llamada, sin encadenar). Bloqueado: ${ti.command}`;
    }
    return null;
  }

  const file = ti.file_path || ti.notebook_path;
  if (!file) return null;
  const rel = path.relative(projectDir, path.resolve(projectDir, file)).split(path.sep).join('/');
  const allowed = WRITE_SCOPES[agent];
  if (rel.startsWith('..') || path.isAbsolute(rel) || !allowed.some((re) => re.test(rel))) {
    const where = allowed.length ? allowed.map(String).join(', ') : 'ninguna ruta (solo lectura)';
    return `El agente "${agent}" no puede escribir en "${rel}". Permitido: ${where}. Si la tarea lo requiere, devuelve STATUS: BLOCKED.`;
  }
  if ((WRITE_DENY[agent] || []).some((re) => re.test(rel))) {
    return `TDD: "${rel}" es un test y solo lo escribe el tester. Haz pasar el test con código de producción; si el test es incorrecto, devuelve STATUS: BLOCKED.`;
  }
  return null;
}

if (require.main === module) {
  let raw = '';
  process.stdin.on('data', (c) => (raw += c));
  process.stdin.on('end', () => {
    let input;
    try {
      input = JSON.parse(raw);
    } catch {
      process.exit(0); // entrada inesperada: no bloquear el trabajo por un fallo del hook
    }
    const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    const reason = decide(input, projectDir);
    if (reason) {
      process.stderr.write(reason + '\n');
      process.exit(2);
    }
    process.exit(0);
  });
}

module.exports = { decide };
