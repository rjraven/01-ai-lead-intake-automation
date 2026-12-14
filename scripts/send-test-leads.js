// Sends the sample leads in data/test-leads.json to the n8n webhook.
// Then check your Google Sheet, your Gmail, and Executions in n8n.
//
// Run: node scripts/send-test-leads.js          (all leads)
//      node scripts/send-test-leads.js T03      (just one, by ID)

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let url = 'http://localhost:5678/webhook/lead-intake';
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  const m = fs.readFileSync(envFile, 'utf8').match(/^\s*N8N_WEBHOOK_URL\s*=\s*(\S+)/m);
  if (m) url = m[1];
}

const only = process.argv[2];
const leads = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'test-leads.json'), 'utf8'))
  .filter((l) => !only || l.id === only);

(async () => {
  console.log(`Sending ${leads.length} test lead(s) to ${url}\n`);
  for (const lead of leads) {
    const { id, expect, ...body } = lead;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      console.log(`${id}  HTTP ${res.status}  expect: ${expect}`);
      if (res.status === 404) {
        console.log('     404 = the workflow is not published. Open it in n8n and click Publish.');
      }
    } catch (err) {
      console.log(`${id}  FAILED to connect: ${err.message}`);
      console.log('     Is n8n running? Double-click 1-start-n8n.bat first.');
      break;
    }
    await new Promise((r) => setTimeout(r, 1500)); // small gap so rows arrive in order
  }
  console.log('\nNow check: Google Sheet (new rows), Gmail (alerts), n8n > Executions.');
})();
