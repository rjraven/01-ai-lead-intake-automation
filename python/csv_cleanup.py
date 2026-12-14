"""
csv_cleanup.py - cleans a messy CSV of old leads.

What it does, in order:
  1. Reads the CSV and tidies the headers (" Full Name " -> "name").
  2. Fixes names: extra spaces and ALL CAPS / all lowercase -> "Juan Dela Cruz".
  3. Fixes emails (trim + lowercase) and flags bad ones (invalid / missing / possible typo).
  4. Fixes dates (3 different formats -> YYYY-MM-DD) and PH phone numbers (-> +639...).
  5. Removes duplicate leads, but first copies any info the duplicate had
     that the kept row was missing (for example a category).
  6. Fills missing categories with AI (OpenRouter). If there is no API key or
     MOCK_AI=true, it uses simple keyword rules instead and says so.
     If the AI answer is broken, the category becomes "Needs review".
  7. Saves the clean CSV and a short report.

Uses only Python's built-in libraries, so there is nothing to pip install.

Run (from the project folder):
    python python/csv_cleanup.py
    python python/csv_cleanup.py --mock          # no API calls
"""

import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
ALLOWED_CATEGORIES = ["Sales", "Support", "Spam", "Other"]
OUTPUT_COLUMNS = [
    "date", "name", "email", "email_status", "phone", "company",
    "message", "category", "category_source", "notes",
]

# Header names we accept, mapped to our standard names.
HEADER_ALIASES = {
    "date": "date", "date received": "date",
    "full name": "name", "name": "name",
    "email": "email", "email address": "email",
    "phone": "phone", "mobile": "phone",
    "company": "company", "business": "company",
    "message": "message", "inquiry": "message",
    "category": "category",
}

EMAIL_PATTERN = re.compile(r"^[^@\s,]+@[^@\s,]+\.[A-Za-z]{2,}$")
TYPO_DOMAINS = {"gmial.com", "gamil.com", "gmail.con", "yaho.com", "yahoo.con",
                "hotmial.com", "exmaple.com", "example.con"}


# ---------- settings ----------

def load_env(path):
    """Read KEY=VALUE lines from .env into os.environ (does not overwrite)."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


# ---------- field cleaners ----------

def clean_name(raw):
    name = " ".join(raw.split())          # collapse extra spaces
    if not name:
        return "", "missing name"
    # Title-case each word, also after hyphens and apostrophes.
    fixed = " ".join(
        "-".join(part[:1].upper() + part[1:].lower() for part in word.split("-"))
        for word in name.split(" ")
    )
    return fixed, ""


def clean_email(raw):
    email = raw.strip().lower()
    if not email:
        return "", "missing"
    if not EMAIL_PATTERN.match(email):
        return email, "invalid"
    if email.split("@", 1)[1] in TYPO_DOMAINS:
        return email, "check typo"
    return email, "valid"


def clean_phone(raw):
    digits = re.sub(r"\D", "", raw)
    if not digits:
        return "", ""
    if digits.startswith("63") and len(digits) == 12:
        return "+" + digits, ""
    if digits.startswith("09") and len(digits) == 11:
        return "+63" + digits[1:], ""
    if digits.startswith("9") and len(digits) == 10:
        return "+63" + digits, ""
    return raw.strip(), "phone format not recognized"


def parse_iso(raw):
    try:
        return datetime.strptime(raw.strip(), "%Y-%m-%d")
    except ValueError:
        return None


def clean_date(raw, known_min, known_max):
    """Return (YYYY-MM-DD, note).

    12/01/2026 could mean Dec 1 or Jan 12. We try both and keep the one that
    falls inside the date range of the clear (YYYY-MM-DD) dates in the file.
    """
    raw = raw.strip()
    if not raw:
        return "", "missing date"
    iso = parse_iso(raw)
    if iso:
        return iso.strftime("%Y-%m-%d"), ""
    for fmt in ("%b %d %Y", "%B %d %Y", "%b %d, %Y"):
        try:
            return datetime.strptime(raw, fmt).strftime("%Y-%m-%d"), ""
        except ValueError:
            pass
    match = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", raw)
    if match:
        a, b, year = (int(x) for x in match.groups())
        options = []
        for month, day in ((a, b), (b, a)):        # month/day first, then day/month
            try:
                options.append(datetime(year, month, day))
            except ValueError:
                pass
        options = list(dict.fromkeys(options))
        if known_min and known_max:
            in_range = [d for d in options if known_min <= d <= known_max]
            if len(in_range) == 1:
                return in_range[0].strftime("%Y-%m-%d"), ""
        if len(options) == 1:
            return options[0].strftime("%Y-%m-%d"), ""
        if options:
            return options[0].strftime("%Y-%m-%d"), "ambiguous date, assumed MM/DD"
    return raw, "date format not recognized"


# ---------- category ----------

def keyword_category(message):
    """Simple rules used in mock mode (no API key needed)."""
    text = message.lower()
    if re.search(r"free|prize|click here|guaranteed|double your money|crypto|!!!", text):
        return "Spam"
    if re.search(r"error|not working|stopped|down|slow|offline|broken|cannot|can't|never arrived|reschedule", text):
        return "Support"
    if re.search(r"how much|price|quote|interested|package|build|install|set up|want a|need \d", text):
        return "Sales"
    return "Other"


def ai_category(message, api_key, model, retries=2):
    """Ask OpenRouter for a category. Returns (category, source)."""
    prompt = (
        "Classify this customer message for a small IT services business.\n"
        f"Allowed categories: {', '.join(ALLOWED_CATEGORIES)}.\n"
        'Reply with JSON only, like {"category": "Sales"}.\n\n'
        f"Message: {message}"
    )
    body = json.dumps({
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0,
    }).encode("utf-8")
    request = urllib.request.Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=body,
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    last_error = ""
    for attempt in range(1 + retries):          # 1 try + 2 retries
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                data = json.loads(response.read().decode("utf-8"))
            content = data["choices"][0]["message"]["content"]
            return parse_category(content), "ai"
        except (urllib.error.URLError, TimeoutError, KeyError, IndexError, json.JSONDecodeError) as err:
            last_error = str(err)
            time.sleep(1 + attempt)
    print(f"  AI call failed after {1 + retries} tries: {last_error}", file=sys.stderr)
    return "Needs review", "ai failed"


def parse_category(content):
    """Pull the category out of the AI reply. Anything unexpected -> Needs review."""
    text = content.strip()
    text = re.sub(r"^```(?:json)?|```$", "", text, flags=re.MULTILINE).strip()
    try:
        value = json.loads(text).get("category", "")
    except (json.JSONDecodeError, AttributeError):
        return "Needs review"
    for allowed in ALLOWED_CATEGORIES:
        if str(value).strip().lower() == allowed.lower():
            return allowed
    return "Needs review"


# ---------- main ----------

def read_rows(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        reader = csv.reader(f)
        headers = next(reader)
        mapped = [HEADER_ALIASES.get(h.strip().lower(), h.strip().lower()) for h in headers]
        rows = []
        for line_no, values in enumerate(reader, start=2):
            if not any(v.strip() for v in values):
                continue
            row = dict(zip(mapped, values))
            row["_line"] = line_no
            rows.append(row)
    return rows


def main():
    parser = argparse.ArgumentParser(description="Clean a messy leads CSV.")
    parser.add_argument("--input", default=str(PROJECT_ROOT / "data" / "messy_leads.csv"))
    parser.add_argument("--output", default=str(PROJECT_ROOT / "data" / "cleaned_leads.csv"))
    parser.add_argument("--report", default=str(PROJECT_ROOT / "data" / "cleanup_report.md"))
    parser.add_argument("--mock", action="store_true", help="Use keyword rules, no API calls")
    args = parser.parse_args()

    load_env(PROJECT_ROOT / ".env")
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    model = os.environ.get("OPENROUTER_MODEL", "").strip()
    use_mock = (args.mock or os.environ.get("MOCK_AI", "").lower() == "true"
                or not api_key or api_key == "your-key-here" or not model)

    rows = read_rows(args.input)
    stats = {"rows_in": len(rows), "names_fixed": 0, "emails_invalid": 0, "emails_missing": 0,
             "emails_typo": 0, "dates_fixed": 0, "phones_fixed": 0, "duplicates_removed": 0,
             "categories_filled": 0, "needs_review": 0}

    iso_dates = [d for d in (parse_iso(r.get("date", "")) for r in rows) if d]
    known_min, known_max = (min(iso_dates), max(iso_dates)) if iso_dates else (None, None)

    # Steps 2-4: clean each field.
    cleaned = []
    for row in rows:
        notes = []
        name, note = clean_name(row.get("name", ""))
        if note:
            notes.append(note)
        elif name != row.get("name", ""):
            stats["names_fixed"] += 1
        email, email_status = clean_email(row.get("email", ""))
        stats["emails_invalid"] += email_status == "invalid"
        stats["emails_missing"] += email_status == "missing"
        stats["emails_typo"] += email_status == "check typo"
        date, note = clean_date(row.get("date", ""), known_min, known_max)
        if note:
            notes.append(note)
        elif date != row.get("date", "").strip():
            stats["dates_fixed"] += 1
        phone, note = clean_phone(row.get("phone", ""))
        if note:
            notes.append(note)
        elif phone and phone != row.get("phone", ""):
            stats["phones_fixed"] += 1
        category = row.get("category", "").strip().title()
        cleaned.append({
            "date": date, "name": name, "email": email, "email_status": email_status,
            "phone": phone, "company": " ".join(row.get("company", "").split()),
            "message": " ".join(row.get("message", "").split()),
            "category": category if category in ALLOWED_CATEGORIES else "",
            "category_source": "original" if category in ALLOWED_CATEGORIES else "",
            "notes": notes, "_line": row["_line"],
        })

    # Step 5: remove duplicates. Same valid email = same person.
    # No valid email? Then same name + phone + message = duplicate.
    kept, seen = [], {}
    for row in cleaned:
        if row["email_status"] in ("valid", "check typo"):
            key = ("email", row["email"])
        else:
            key = ("other", row["name"].lower(), row["phone"], row["message"].lower())
        if key in seen:
            first = seen[key]
            for field in ("name", "phone", "company", "category", "category_source", "date"):
                if not first[field] and row[field]:
                    first[field] = row[field]      # keep info only the duplicate had
            first["notes"].append(f"merged duplicate from line {row['_line']}")
            stats["duplicates_removed"] += 1
        else:
            seen[key] = row
            kept.append(row)

    # Step 6: fill missing categories.
    mode = "mock (keyword rules)" if use_mock else f"AI via OpenRouter ({model})"
    print(f"Filling missing categories using: {mode}")
    for row in kept:
        if row["category"]:
            continue
        if use_mock:
            row["category"], row["category_source"] = keyword_category(row["message"]), "mock"
        else:
            row["category"], row["category_source"] = ai_category(row["message"], api_key, model)
        stats["categories_filled"] += 1
        if row["category"] == "Needs review":
            stats["needs_review"] += 1

    # Step 7: save.
    with open(args.output, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=OUTPUT_COLUMNS)
        writer.writeheader()
        for row in kept:
            out = {k: row[k] for k in OUTPUT_COLUMNS if k != "notes"}
            out["notes"] = "; ".join(row["notes"])
            writer.writerow(out)

    stats["rows_out"] = len(kept)
    report = [
        "# CSV cleanup report",
        "",
        f"- Run at: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
        f"- Input: `{Path(args.input).name}`  ->  Output: `{Path(args.output).name}`",
        f"- Category mode: {mode}",
        "",
        "| Check | Count |",
        "|---|---|",
    ]
    labels = {
        "rows_in": "Rows in", "rows_out": "Rows out", "duplicates_removed": "Duplicates removed",
        "names_fixed": "Names fixed", "dates_fixed": "Dates fixed", "phones_fixed": "Phones fixed",
        "emails_invalid": "Invalid emails flagged", "emails_missing": "Missing emails",
        "emails_typo": "Possible email typos flagged", "categories_filled": "Categories filled",
        "needs_review": "Categories set to Needs review",
    }
    report += [f"| {labels[k]} | {stats[k]} |" for k in labels]
    Path(args.report).write_text("\n".join(report) + "\n", encoding="utf-8")

    print("\n".join(report[6:]))
    print(f"\nSaved: {args.output}\nReport: {args.report}")


if __name__ == "__main__":
    main()
