// Loads the workflows from n8n/workflows/ into your local n8n.
//
// The workflow files in the repo have placeholders like __ALERT_EMAIL__ so that
// no personal info goes to GitHub. This script fills them in from your .env,
// writes temporary copies to build/ (ignored by git), imports them, and
// creates the n8n credentials (OpenRouter key, Google client) from .env too.
//
// Run: node scripts/import-workflows.js   (or double-click 2-import-workflows.bat)

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const N8N = process.env.N8N_CMD || 'npx --yes n8n@2.50.9';
const BUILD = path.join(ROOT, 'build');

function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) {
    console.error('\nNo .env file found. Copy .env.example to .env and fill it in first.\n');
    process.exit(1);
  }
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

function run(cmd) {
  console.log('> ' + cmd);
  execSync(cmd, { stdio: 'inherit', cwd: ROOT });
}

const env = loadEnv();

// Show what was found, without printing secrets, so setup mistakes are easy to spot.
console.log('\nSettings found in .env:');
for (const key of ['OPENROUTER_API_KEY', 'OPENROUTER_MODEL', 'ALERT_EMAIL', 'GOOGLE_SHEET_ID', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) {
  const v = env[key] || '';
  const secret = /KEY|SECRET/.test(key);
  const shown = !v ? 'EMPTY' : secret ? `set (${v.length} characters)` : v.length > 30 ? v.slice(0, 12) + '...' + v.slice(-12) : v;
  console.log(`  ${key.padEnd(22)} ${shown}`);
}
console.log('');

const required = ['OPENROUTER_API_KEY', 'OPENROUTER_MODEL', 'ALERT_EMAIL', 'GOOGLE_SHEET_ID'];
const missing = required.filter((k) => !env[k] || /your-|example\.com|^paste/i.test(env[k]));
if (missing.length) {
  console.error('\nPlease fill these in your .env first: ' + missing.join(', ') + '\n');
  process.exit(1);
}

const placeholders = {
  __OPENROUTER_MODEL__: env.OPENROUTER_MODEL,
  __ALERT_EMAIL__: env.ALERT_EMAIL,
  __GOOGLE_SHEET_ID__: env.GOOGLE_SHEET_ID,
};

// 1. Workflows with placeholders filled in.
const wfOut = path.join(BUILD, 'workflows');
fs.rmSync(BUILD, { recursive: true, force: true });
fs.mkdirSync(wfOut, { recursive: true });
for (const name of fs.readdirSync(path.join(ROOT, 'n8n', 'workflows'))) {
  if (!name.endsWith('.json')) continue;
  let text = fs.readFileSync(path.join(ROOT, 'n8n', 'workflows', name), 'utf8');
  for (const [ph, value] of Object.entries(placeholders)) {
    text = text.split(ph).join(value.replace(/\\/g, '\\\\').replace(/"/g, '\\"'));
  }
  fs.writeFileSync(path.join(wfOut, name), text);
}

// 2. Credentials (the IDs match the ones used inside the workflow files).
const credentials = [
  {
    id: 'leadIntakeOpenRtr',
    name: 'OpenRouter API',
    type: 'httpHeaderAuth',
    data: { name: 'Authorization', value: 'Bearer ' + env.OPENROUTER_API_KEY },
  },
];
// Always create the Google credentials, even if the client ID is still empty.
// n8n refuses to publish a workflow that points to a credential that doesn't
// exist. An empty one is fine until you sign in.
const google = { clientId: env.GOOGLE_CLIENT_ID || '', clientSecret: env.GOOGLE_CLIENT_SECRET || '' };
credentials.push(
  { id: 'leadIntakeGSheets', name: 'Google Sheets account', type: 'googleSheetsOAuth2Api', data: { ...google } },
  { id: 'leadIntakeGmail01', name: 'Gmail account', type: 'gmailOAuth2', data: { ...google } },
);
if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
  console.log('\nNote: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are empty. The Google credentials');
  console.log('were created empty. Fill them in and run this again before signing in to Google.\n');
}
// Only create credentials that don't exist yet. Re-importing an existing Google
// credential would wipe its sign-in token and disconnect Google.
// Use --update-keys to overwrite them on purpose (then sign in to Google again).
const updateKeys = process.argv.includes('--update-keys');
let existingIds = [];
if (!updateKeys) {
  const existingFile = path.join(BUILD, 'existing-credentials.json');
  try {
    execSync(`${N8N} export:credentials --all --output="${existingFile}"`, { stdio: 'ignore', cwd: ROOT });
    const list = JSON.parse(fs.readFileSync(existingFile, 'utf8'));
    existingIds = (Array.isArray(list) ? list : [list]).map((c) => c.id);
  } catch {
    existingIds = []; // no credentials yet
  } finally {
    fs.rmSync(existingFile, { force: true });
  }
}
const toImport = credentials.filter((c) => !existingIds.includes(c.id));
for (const c of credentials.filter((c) => existingIds.includes(c.id))) {
  console.log(`Keeping existing credential "${c.name}" (use --update-keys to replace it).`);
}

const credFile = path.join(BUILD, 'credentials.json');
fs.writeFileSync(credFile, JSON.stringify(toImport, null, 2));

try {
  if (toImport.length) run(`${N8N} import:credentials --input="${credFile}"`);
  run(`${N8N} import:workflow --separate --input="${wfOut}"`);
  // Publish both. n8n 2.x will NOT run an error workflow that is unpublished.
  run(`${N8N} publish:workflow --id=leadIntakeErrorWf`);
  run(`${N8N} publish:workflow --id=leadIntakeMainWf1`);
} finally {
  fs.rmSync(credFile, { force: true }); // never leave the key lying around in a file
}

console.log('\nDone. Refresh http://localhost:5678 in your browser to see the workflows.');
