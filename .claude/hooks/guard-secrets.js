#!/usr/bin/env node
// PreToolUse (Bash): antes de cualquier "git commit" busca claves de API en lo que podría
// entrar al commit. El repositorio es público: una clave subida queda expuesta al instante.
// Escanea cambios rastreados (git diff HEAD) + archivos nuevos no ignorados, porque el comando
// puede hacer "git add ... && git commit" y el área de staging aún no refleja ese add.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PATTERNS = [
  ['Google/Gemini API key', /AIza[0-9A-Za-z_-]{35}/],
  ['Groq API key', /gsk_[A-Za-z0-9]{20,}/],
  ['OpenRouter API key', /sk-or-[A-Za-z0-9-]{20,}/],
  ['Anthropic API key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI API key', /sk-proj-[A-Za-z0-9_-]{20,}/],
  ['Hugging Face token', /hf_[A-Za-z0-9]{30,}/],
  ['GitHub token', /(gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{20,})/],
  ['Clave privada', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];
const MAX_FILE_BYTES = 1024 * 1024;

function git(args, cwd) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return '';
  }
}

function findSecrets(cwd) {
  const hits = [];
  const check = (where, text) => {
    for (const [name, re] of PATTERNS) if (re.test(text)) hits.push(`${name} en ${where}`);
  };

  // Líneas añadidas en archivos rastreados (en staging o no). Sin HEAD (primer commit) usa --cached.
  const hasHead = git(['rev-parse', '--verify', 'HEAD'], cwd).trim() !== '';
  const diff = git(hasHead ? ['diff', 'HEAD', '-U0'] : ['diff', '--cached', '-U0'], cwd);
  let current = '?';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) current = line.replace(/^\+\+\+ (b\/)?/, '');
    else if (line.startsWith('+')) check(current, line);
  }

  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'], cwd).split('\0').filter(Boolean);
  for (const rel of untracked) {
    const full = path.join(cwd, rel);
    try {
      if (fs.statSync(full).size <= MAX_FILE_BYTES) check(rel, fs.readFileSync(full, 'utf8'));
    } catch {}
  }

  // .env forzado con "git add -f"
  const staged = git(['diff', '--cached', '--name-only'], cwd).split('\n');
  if (staged.some((f) => /(^|\/)\.env(\..+)?$/.test(f) && !f.endsWith('.env.example'))) hits.push('archivo .env en staging');

  return [...new Set(hits)];
}

if (require.main === module) {
  let raw = '';
  process.stdin.on('data', (c) => (raw += c));
  process.stdin.on('end', () => {
    let input;
    try {
      input = JSON.parse(raw);
    } catch {
      process.exit(0);
    }
    const cmd = (input.tool_input && input.tool_input.command) || '';
    if (!/\bgit\b[^\n]*\bcommit\b/.test(cmd)) process.exit(0);
    const cwd = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    const hits = findSecrets(cwd);
    if (hits.length) {
      process.stderr.write(
        'Commit bloqueado: posibles secretos detectados (no se muestran sus valores):\n- ' +
          hits.join('\n- ') +
          '\nMueve el valor a .env (ignorado) y usa .env.example con la variable vacía.\n'
      );
      process.exit(2);
    }
    process.exit(0);
  });
}

module.exports = { findSecrets, PATTERNS };
