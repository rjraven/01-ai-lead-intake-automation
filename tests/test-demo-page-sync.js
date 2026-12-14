// Checks that the browser demo (demo/demo-logic.js) runs exactly the same
// Code-node scripts as the n8n demo workflow, and that the demo workflow's
// "Prepare lead" and "Validate AI result" match the REAL workflow.
// Run: node tests/test-demo-page-sync.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const demoWf = require(path.join(root, 'n8n', 'demo', 'lead-intake-demo.json'));
const mainWf = require(path.join(root, 'n8n', 'workflows', 'lead-intake-main.json'));
const code = (wf, name) => wf.nodes.find((n) => n.name === name).parameters.jsCode;

const window = {};
new Function('window', fs.readFileSync(path.join(root, 'demo', 'demo-logic.js'), 'utf8'))(window);
const page = window.DEMO_NODES;

const checks = [
  ['page Prepare lead == demo workflow', page.prepareLead, code(demoWf, 'Prepare lead')],
  ['page Mock AI == demo workflow', page.mockAi, code(demoWf, 'Mock AI (keyword rules)')],
  ['page Validate AI result == demo workflow', page.validateAi, code(demoWf, 'Validate AI result')],
  ['page Show result == demo workflow', page.showResult, code(demoWf, 'Show result (instead of Sheets + Gmail)')],
  ['demo Validate AI result == REAL workflow', code(demoWf, 'Validate AI result'), code(mainWf, 'Validate AI result')],
  ['demo Prepare lead == REAL workflow (except model name)', code(demoWf, 'Prepare lead'),
    code(mainWf, 'Prepare lead').replace("'__OPENROUTER_MODEL__'", "'demo-keyword-rules'")],
];
let passed = 0;
for (const [label, a, b] of checks) {
  try { assert.strictEqual(a, b); console.log('PASS  ' + label); passed++; }
  catch { console.log('FAIL  ' + label); }
}
console.log(`\n${passed}/${checks.length} passed`);
process.exit(passed === checks.length ? 0 : 1);
