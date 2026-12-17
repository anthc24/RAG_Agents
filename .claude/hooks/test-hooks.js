#!/usr/bin/env node
// Autotest de los hooks: node .claude/hooks/test-hooks.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { decide } = require('./enforce-scope');
const { findSecrets } = require('./guard-secrets');

const P = path.resolve('/proj');
const w = (agent, file) => decide({ agent_type: agent, tool_name: 'Write', tool_input: { file_path: file } }, P);
const b = (agent, command) => decide({ agent_type: agent, tool_name: 'Bash', tool_input: { command } }, P);

// --- enforce-scope ---
assert.strictEqual(w(undefined, path.join(P, 'frontend/x.ts')), null, 'sin agente no se restringe');
assert.strictEqual(w('implementer-backend', path.join(P, 'backend/app/main.py')), null);
assert.strictEqual(w('implementer-backend', '.env.example'), null, 'ruta relativa');
assert.ok(w('implementer-backend', path.join(P, 'frontend/src/App.tsx')));
assert.ok(w('implementer-backend', path.join(P, 'backend/../frontend/a.ts')), 'no escapa con ..');
assert.ok(w('implementer-backend', path.resolve('/otro/backend/x.py')), 'fuera del proyecto');
assert.ok(w('implementer-backend', path.join(P, 'backend/tests/test_ingest.py')), 'TDD: implementer no toca tests');
assert.ok(w('implementer-backend', path.join(P, 'backend/tests/conftest.py')), 'TDD: ni fixtures');
assert.strictEqual(w('implementer-frontend', path.join(P, 'frontend/src/App.tsx')), null);
assert.ok(w('implementer-frontend', path.join(P, 'backend/x.py')));
assert.ok(w('implementer-frontend', path.join(P, 'frontend/src/App.test.tsx')), 'TDD: implementer no toca tests');
assert.ok(w('implementer-frontend', path.join(P, 'frontend/e2e/ingest.spec.ts')), 'TDD: implementer no toca e2e');
assert.ok(w('implementer-frontend', path.join(P, 'frontend/playwright.config.ts')), 'TDD: implementer no toca playwright.config');
assert.ok(w('rag-pipeline-reviewer', path.join(P, 'backend/app/x.py')), 'rag reviewer solo lectura');
assert.strictEqual(b('rag-pipeline-reviewer', 'git diff HEAD'), null);
assert.ok(b('rag-pipeline-reviewer', 'pip install ragas'));
assert.strictEqual(w('tester', path.join(P, 'backend/tests/test_ingest.py')), null);
assert.strictEqual(w('tester', path.join(P, 'frontend/src/App.test.tsx')), null);
assert.strictEqual(w('tester', path.join(P, 'frontend/e2e/ingest.spec.ts')), null, 'tester puede escribir e2e');
assert.strictEqual(w('tester', path.join(P, 'frontend/playwright.config.ts')), null, 'tester puede configurar playwright');
assert.strictEqual(w('tester', path.join(P, 'tmp/e2e-screenshots/etapa1.png')), null, 'tester puede guardar capturas e2e');
assert.ok(w('tester', path.join(P, 'backend/app/main.py')));
assert.ok(w('reviewer', path.join(P, 'specs/tasks.md')));
assert.ok(w('explorer', path.join(P, 'README.md')));
assert.strictEqual(w('orchestrator', path.join(P, 'specs/tasks.md')), null);
assert.ok(w('orchestrator', path.join(P, 'AGENTS.md')));
assert.ok(w('orchestrator', path.join(P, 'backend/x.py')));

assert.strictEqual(b('reviewer', 'git diff HEAD'), null);
assert.strictEqual(b('reviewer', 'git status --short'), null);
assert.ok(b('reviewer', 'rm -rf backend'));
assert.ok(b('reviewer', 'git diff && rm x'));
assert.ok(b('reviewer', 'git diff > out.txt'));
assert.strictEqual(b('orchestrator', 'git commit -m "feat: T1 x\n\nCo-Authored-By: Claude <noreply@anthropic.com>"'), null);
assert.strictEqual(b('orchestrator', 'git add backend/app/main.py specs/tasks.md'), null);
assert.ok(b('orchestrator', 'git add . && git push'));
assert.ok(b('orchestrator', 'pytest -q'));
assert.strictEqual(b('implementer-backend', 'pytest -q'), null, 'implementadores ejecutan libremente');

// --- guard-secrets (repo temporal) ---
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-secrets-'));
const g = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
g('init', '-q');
fs.writeFileSync(path.join(repo, 'ok.py'), 'API_KEY = os.environ["GROQ_API_KEY"]\n');
assert.deepStrictEqual(findSecrets(repo), [], 'sin secretos');
const fakeKey = 'gsk' + '_' + 'a'.repeat(40); // construida para no dejar una clave literal en este archivo
fs.writeFileSync(path.join(repo, 'config.py'), `KEY = "${fakeKey}"\n`);
assert.ok(findSecrets(repo).some((h) => h.includes('Groq') && h.includes('config.py')), 'detecta clave en archivo nuevo');

// Ejecución real del script por stdin: bloquea con código 2 y no imprime el valor
const run = (command) =>
  spawnSync(process.execPath, [path.join(__dirname, 'guard-secrets.js')], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: repo }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    encoding: 'utf8',
  });
const blocked = run('git add . && git commit -m x');
assert.strictEqual(blocked.status, 2);
assert.ok(!blocked.stderr.includes(fakeKey), 'no filtra el valor');
assert.strictEqual(run('git status').status, 0, 'solo actúa en commits');
fs.rmSync(repo, { recursive: true, force: true });

console.log('hooks OK');
