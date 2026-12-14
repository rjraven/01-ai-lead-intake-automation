# Workflow notes

One section per automation: what starts it, what it does, and what to do if it fails.

---

## 1. Lead Intake - AI Triage (n8n)

File: `n8n/workflows/lead-intake-main.json`

**Trigger:** a POST to `http://localhost:5678/webhook/lead-intake` (from your website's contact form, or `4-send-test-leads.bat`). The workflow must be **published** for this URL to work.

**What it does:**

| # | Node | What happens |
|---|---|---|
| 1 | Contact form webhook | Receives the form data and answers the form right away ("Workflow was started"), so the customer doesn't wait for the AI. |
| 2 | Prepare lead | Trims spaces, lowercases the email, adds a lead ID and the time (Manila), and builds the AI request. |
| 3 | AI classify (OpenRouter) | Asks the AI for `{summary, category, urgency}`. 30-second timeout, **1 try + 2 retries**, 3 seconds apart. If all 3 fail, it passes the error on instead of stopping. |
| 4 | Validate AI result | Checks the AI answer. Broken JSON, unknown category, urgency not 1-3, or an AI error means `category = "Needs review"`. Spam is always urgency 1. Sets `follow_up_due` (urgency 3 = 1 day, 2 = 3 days, 1 = 7 days, Needs review = 1 day, spam = none). |
| 5a | Add row to Google Sheet | Appends the lead to the `Leads` tab. Cell format is `RAW` so values are saved exactly as sent (keeps the 0 in phone numbers). |
| 5b | Urgent and not spam? | True only if urgency is 3 and category is not Spam. |
| 6 | Send urgent alert (Gmail) | Emails the owner with the lead details. |

**If it fails:**

| What you see | Likely cause | What to do |
|---|---|---|
| Form says "could not be sent" | n8n isn't running | Double-click `1-start-n8n.bat` and keep the window open. |
| HTTP 404 from the webhook | Workflow not published | Open the workflow in n8n and click **Publish**. |
| Rows say `Needs review` with `ai_error: 401` | Wrong or expired OpenRouter key | Fix `OPENROUTER_API_KEY` in `.env`, then in PowerShell run `.\2-import-workflows.bat --update-keys`. This replaces all credentials, so sign in to Google again in n8n > Credentials. |
| `ai_error: 402` | OpenRouter account has no credits | Add credits at openrouter.ai or switch to a free model. |
| `ai_error: 400` / `404` | Model ID wrong | Check `OPENROUTER_MODEL` against openrouter.ai/models and re-import. |
| `invalid_json: ...` | The AI replied in the wrong format | Nothing breaks. A person sorts the lead by hand. If it happens often, try another model. |
| Error email: "Add row to Google Sheet" failed | Google sign-in expired (in Testing mode this can happen after about 7 days), sheet ID wrong, or the tab isn't named `Leads` | In n8n, open Credentials > Google Sheets account > reconnect. Check the tab name. |
| Error email: "Send urgent alert" failed | Gmail sign-in expired | Credentials > Gmail account > reconnect. |

Note: if the Google Sheet step fails, the urgent alert for that lead is **not** sent, because n8n stops the run at the first error. You still get the error email.

---

**Re-running the import is safe:** `2-import-workflows.bat` updates the workflows but keeps credentials that already exist, so your Google sign-in stays connected. Only `--update-keys` replaces them.

---

## 2. Lead Intake - Error Alert (n8n)

File: `n8n/workflows/lead-intake-error-alert.json`

**Trigger:** n8n's Error Trigger. It runs when the main workflow fails, because the main workflow's settings name it as the Error Workflow.

**What it does:** emails `ALERT_EMAIL` with the workflow name, the node that failed, the error message and a link to the failed run.

**Important:** this workflow must be **published** too, or n8n skips it. `2-import-workflows.bat` publishes it for you.

**If it fails:** usually the Gmail sign-in expired. Check n8n > Executions, then reconnect the Gmail credential.

---

## 3. csv_cleanup.py (Python)

**Trigger:** run by hand with `3-run-cleanup.bat` (add `--mock` to skip the AI).

**What it does:** reads `data/messy_leads.csv`, then fixes names, emails, dates and phone numbers, removes duplicates, fills missing categories with AI, and writes `data/cleaned_leads.csv` plus `data/cleanup_report.md`.

**If it fails:**
- `python is not recognized`: Python isn't on PATH. Reinstall Python and tick "Add to PATH".
- Categories say `Needs review` with "AI call failed" in the window: check the key and model in `.env`, or run with `--mock`.

---

## 4. Demo mode (no accounts)

File: `n8n/demo/lead-intake-demo.json`, run with `node scripts/demo.js`. The live demo page (`demo/index.html`) runs the same code in the browser.

**Trigger:** POST to `http://localhost:5678/webhook/lead-intake-demo`.

**What it does:** the same Prepare lead + Validate AI result code as the main workflow, but the AI is keyword rules and the webhook replies with the row it *would* save and the alert it *would* send. Nothing is saved or emailed. Put `[simulate-ai-error]` or `[simulate-bad-json]` in a message to test the failure paths.

**If it fails:** `Demo webhook never became available` means n8n didn't finish starting. Run `node scripts/demo.js` again. On the first run, `npx` has to download n8n, which takes a few minutes.

---

## 5. GitHub Actions (`.github/workflows/ci.yml`)

**Trigger:** every push and pull request, or by hand from the Actions tab.

**What it does:** runs the Node and Python unit tests, the Python cleanup in mock mode, and demo mode end to end in a fresh n8n. Results appear in the run's summary page.

**If it fails:** open the failed job in the Actions tab. The step name shows which part broke.
