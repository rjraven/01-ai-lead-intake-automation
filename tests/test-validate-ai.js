// Tests the "Validate AI result" Code node without running n8n.
// It reads the node's code straight from the workflow file, feeds it fake AI
// answers, and checks the result. Run: node tests/test-validate-ai.js

const assert = require('assert');
const path = require('path');

const wf = require(path.join(__dirname, '..', 'n8n', 'workflows', 'lead-intake-main.json'));
const code = wf.nodes.find((n) => n.name === 'Validate AI result').parameters.jsCode;
const ifExpr = wf.nodes.find((n) => n.name === 'Urgent and not spam?')
  .parameters.conditions.conditions[0].leftValue.replace(/^=\{\{|\}\}$/g, '');

// Tiny stand-in for n8n's $now (a Luxon date) - only what the node uses.
const fakeNow = { setZone: () => fakeNow, plus: () => fakeNow, toFormat: () => '2026-01-01 09:00' };
const lead = { lead_id: 'L-1', received_at: 'x', name: 'A', email: 'a@example.com', phone: '', company: '', message: 'm' };

function runNode(aiOutput) {
  const node = new Function('$input', '$', '$now', code);
  const out = node({ all: () => [{ json: aiOutput }] }, () => ({ all: () => [{ json: lead }] }), fakeNow)[0].json;
  out.alert = new Function('$json', 'return ' + ifExpr)(out);
  return out;
}
const reply = (content) => ({ choices: [{ message: { content } }] });

const cases = [
  ['clean JSON', reply('{"summary":"POS down","category":"Support","urgency":3}'), 'Support', 3, true],
  ['JSON in a code fence, lowercase, urgency as text', reply('```json\n{"summary":"s","category":"sales","urgency":"2"}\n```'), 'Sales', 2, false],
  ['extra words around the JSON', reply('Sure! {"summary":"s","category":"Other","urgency":1} Hope this helps'), 'Other', 1, false],
  ['no JSON at all', reply('The category is Sales.'), 'Needs review', '', false],
  ['category not allowed', reply('{"summary":"s","category":"Billing","urgency":2}'), 'Needs review', '', false],
  ['urgency out of range', reply('{"summary":"s","category":"Sales","urgency":5}'), 'Needs review', '', false],
  ['spam marked urgent', reply('{"summary":"s","category":"Spam","urgency":3}'), 'Spam', 1, false],
  ['empty AI response', { choices: [] }, 'Needs review', '', false],
  ['AI call failed after retries', { error: { message: 'timeout of 30000ms exceeded' } }, 'Needs review', '', false],
];

let passed = 0;
for (const [label, input, category, urgency, alert] of cases) {
  const out = runNode(input);
  try {
    assert.strictEqual(out.category, category);
    assert.strictEqual(out.urgency, urgency);
    assert.strictEqual(out.alert, alert);
    console.log(`PASS  ${label}`);
    passed++;
  } catch (e) {
    console.log(`FAIL  ${label}: got category=${out.category} urgency=${out.urgency} alert=${out.alert}`);
  }
}
console.log(`\n${passed}/${cases.length} passed`);
process.exit(passed === cases.length ? 0 : 1);
