// DEMO MODE - try the whole flow with NO accounts and NO API keys.
//
// What it does:
//   1. Loads the demo workflow (n8n/demo/lead-intake-demo.json) into n8n and publishes it.
//   2. Starts n8n if it isn't already running.
//   3. Sends 7 test leads (data/demo-leads.json) and checks each answer
//      against the expected category, urgency and alert.
//   4. Prints a results table and saves it to demo-results.md.
//
// The demo uses the SAME "Prepare lead" and "Validate AI result" code as the
// real workflow. Only the AI (keyword rules instead) and Google Sheets/Gmail
// (shown instead of saved/sent) are replaced.
//
// Run:  node scripts/demo.js
//       node scripts/demo.js --ci   (used by GitHub Actions: stops n8n at the end)

const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const N8N = process.env.N8N_CMD || 'npx --yes n8n@2.50.9';
const BASE = process.env.N8N_URL || 'http://localhost:5678';
const CI = process.argv.includes('--ci');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function isUp() {
  try {
    const res = await fetch(BASE + '/healthz');
    return res.ok;
  } catch {
    return false;
  }
}

async function postLead(lead) {
  // Right after start/publish, n8n can take a few seconds to register the webhook (404 until then).
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      const res = await fetch(BASE + '/webhook/lead-intake-demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(lead),
      });
      if (res.status !== 404) return { status: res.status, body: await res.json() };
    } catch {
      // n8n not answering yet
    }
    await sleep(2000);
  }
  throw new Error('Demo webhook never became available (still 404 after 60 s).');
}

function check(expect, body) {
  const row = body.row_that_would_be_saved || {};
  const alert = body.alert_that_would_be_sent !== null && body.alert_that_would_be_sent !== undefined;
  const problems = [];
  if (row.category !== expect.category) problems.push(`category ${row.category} != ${expect.category}`);
  if (row.urgency !== expect.urgency) problems.push(`urgency ${row.urgency} != ${expect.urgency}`);
  if (alert !== expect.alert) problems.push(`alert ${alert} != ${expect.alert}`);
  if (expect.ai_status_starts && !String(row.ai_status).startsWith(expect.ai_status_starts)) {
    problems.push(`ai_status "${row.ai_status}" should start with ${expect.ai_status_starts}`);
  }
  return { row, alert, problems };
}

(async () => {
  console.log('\n=== Lead Intake DEMO (no accounts needed) ===\n');

  console.log('1) Loading the demo workflow into n8n...');
  execSync(`${N8N} import:workflow --input="${path.join(ROOT, 'n8n', 'demo', 'lead-intake-demo.json')}"`, { stdio: 'ignore', cwd: ROOT });
  execSync(`${N8N} publish:workflow --id=leadIntakeDemoWf1`, { stdio: 'ignore', cwd: ROOT });

  let child = null;
  if (await isUp()) {
    console.log('2) n8n is already running. Using it.');
  } else {
    console.log('2) Starting n8n (first time can take a few minutes)...');
    child = spawn(`${N8N} start`, { cwd: ROOT, shell: true, stdio: 'ignore', detached: process.platform !== 'win32' });
    for (let i = 0; i < 150 && !(await isUp()); i++) await sleep(2000);
    if (!(await isUp())) throw new Error('n8n did not start within 5 minutes.');
  }

  console.log('3) Sending 7 demo leads...\n');
  const leads = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'demo-leads.json'), 'utf8'));
  const lines = [
    '| ID | Scenario | Category | Urgency | Alert? | ai_status | Result |',
    '|---|---|---|---|---|---|---|',
  ];
  let passed = 0;
  for (const t of leads) {
    const { status, body } = await postLead(t.lead);
    const { row, alert, problems } = check(t.expect, body);
    const ok = status === 200 && problems.length === 0;
    if (ok) passed++;
    const result = ok ? 'PASS' : 'FAIL: ' + (status !== 200 ? `HTTP ${status}` : problems.join('; '));
    console.log(`${t.id}  ${ok ? 'PASS' : 'FAIL'}  ${t.scenario.padEnd(42)} -> ${row.category}, urgency ${row.urgency || '-'}, alert ${alert ? 'yes' : 'no'}`);
    if (!ok) console.log('      ' + result);
    lines.push(`| ${t.id} | ${t.scenario} | ${row.category} | ${row.urgency || '-'} | ${alert ? 'yes' : 'no'} | ${String(row.ai_status).split(':')[0]} | ${ok ? 'PASS' : 'FAIL'} |`);
  }

  const summary = `${passed}/${leads.length} demo checks passed`;
  console.log(`\n${summary}`);
  const report = `## Demo mode results\n\n${summary} (AI simulated with keyword rules, nothing saved or emailed).\n\n${lines.join('\n')}\n`;
  fs.writeFileSync(path.join(ROOT, 'demo-results.md'), report);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);

  if (child && CI) {
    try { process.kill(-child.pid); } catch { child.kill(); }
  } else {
    console.log(`\nOpen ${BASE} to see each run under "Lead Intake - DEMO (no accounts)" > Executions.`);
    console.log('(First time? n8n will ask you to create a local owner account. It stays on this computer.)');
  }
  process.exit(passed === leads.length ? 0 : 1);
})().catch((err) => {
  console.error('\nDemo failed: ' + err.message);
  process.exit(1);
});
