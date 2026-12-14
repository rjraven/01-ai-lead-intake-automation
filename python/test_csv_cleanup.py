"""Small tests for csv_cleanup.py. Run: python -m unittest discover python"""
import unittest
from datetime import datetime

from csv_cleanup import clean_date, clean_email, clean_name, clean_phone, parse_category


class TestCleaners(unittest.TestCase):
    def test_name_spaces_and_caps(self):
        self.assertEqual(clean_name("  JUAN   DELA CRUZ ")[0], "Juan Dela Cruz")

    def test_name_missing_is_flagged(self):
        self.assertEqual(clean_name("   "), ("", "missing name"))

    def test_email_lowercased(self):
        self.assertEqual(clean_email(" MARK.LIM@EXAMPLE.COM "), ("mark.lim@example.com", "valid"))

    def test_bad_emails_flagged(self):
        for bad in ["ana@@example.com", "pedro.garcia example.com", "juan@example", "joy@example,com"]:
            self.assertEqual(clean_email(bad)[1], "invalid", bad)

    def test_email_typo_domain(self):
        self.assertEqual(clean_email("mika@exmaple.com")[1], "check typo")

    def test_ph_phone_formats(self):
        for raw in ["09171234567", "0917 123 4567", "9171234567", "+639171234567"]:
            self.assertEqual(clean_phone(raw)[0], "+639171234567", raw)

    def test_ambiguous_date_uses_file_range(self):
        lo, hi = datetime(2026, 12, 1), datetime(2026, 12, 10)
        self.assertEqual(clean_date("02/12/2026", lo, hi)[0], "2026-12-02")
        self.assertEqual(clean_date("12/05/2026", lo, hi)[0], "2026-12-05")
        self.assertEqual(clean_date("Dec 4 2026", lo, hi)[0], "2026-12-04")


class TestAiReplyParsing(unittest.TestCase):
    def test_plain_json(self):
        self.assertEqual(parse_category('{"category": "Sales"}'), "Sales")

    def test_json_in_code_fence(self):
        self.assertEqual(parse_category('```json\n{"category": "support"}\n```'), "Support")

    def test_broken_json_needs_review(self):
        self.assertEqual(parse_category("Sure! The category is Sales."), "Needs review")

    def test_unknown_category_needs_review(self):
        self.assertEqual(parse_category('{"category": "Billing"}'), "Needs review")


if __name__ == "__main__":
    unittest.main()
