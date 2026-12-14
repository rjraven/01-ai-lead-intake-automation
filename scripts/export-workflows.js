// Saves your current n8n workflows back into n8n/workflows/ for GitHub.
//
// It swaps your personal values (email, sheet ID, model) back to placeholders
// and removes run data, so nothing private goes into the repo.
//
// Run: node scripts/export-workflows.js   (or double-click 5-export-workflows.bat)

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const N8N = process.env.N8N_CMD || 'npx --yes n8n@2.50.9';
const OUT_DIR = path.join(ROOT, 'build', 'export');
const WORKFLOWS = {
  leadIntakeMainWf1: 'lead-intake-main.json',
  leadIntakeErrorWf: 'lead-intake-error-alert.json',
};

const env = {};
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const backToPlaceholder = [
  [env.ALERT_EMAIL, '__ALERT_EMAIL__'],
  [env.GOOGLE_SHEET_ID, '__GOOGLE_SHEET_ID__'],
  [env.OPENROUTER_MODEL, '__OPENROUTER_MODEL__'],
].filter(([value]) => value);

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const [id, fileName] of Object.entries(WORKFLOWS)) {
  const tmp = path.join(OUT_DIR, fileName);
  console.log(`> exporting ${id}`);
  execSync(`${N8N} export:workflow --id=${id} --output="${tmp}"`, { stdio: 'ignore', cwd: ROOT });
  let wf = JSON.parse(fs.readFileSync(tmp, 'utf8'));
  if (Array.isArray(wf)) wf = wf[0];

  // Keep only what is needed to rebuild the workflow.
  const keep = ['id', 'name', 'nodes', 'connections', 'settings'];
  const clean = Object.fromEntries(keep.map((k) => [k, wf[k]]));
  clean.pinData = {};
  clean.active = false;

  let text = JSON.stringify(clean, null, 2) + '\n';
  for (const [value, placeholder] of backToPlaceholder) text = text.split(value).join(placeholder);
  fs.writeFileSync(path.join(ROOT, 'n8n', 'workflows', fileName), text);
  console.log(`  saved n8n/workflows/${fileName}`);
}
console.log('\nDone. Review the changes with git diff, then commit them.');
