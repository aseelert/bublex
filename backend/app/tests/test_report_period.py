"""The manager report chat answers for the period a question names."""
import os
import sys
from datetime import date

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.services.report_period import period_from_question  # noqa: E402

TODAY = date(2026, 10, 17)


def test_years_quarters_and_months():
    assert period_from_question("give my manager an overview of my 2026", TODAY) == ("2026-01-01", "2026-10-17")
    assert period_from_question("What did we do in 2025?", TODAY) == ("2025-01-01", "2025-12-31")
    assert period_from_question("Q3 summary", TODAY) == ("2026-07-01", "2026-09-30")
    assert period_from_question("Q4 2025 wins", TODAY) == ("2025-10-01", "2025-12-31")
    assert period_from_question("Q4 plans", TODAY) == ("2026-10-01", "2026-10-17")
    assert period_from_question("what happened last month", TODAY) == ("2026-09-01", "2026-09-30")
    assert period_from_question("Was lief dieses Jahr?", TODAY) == ("2026-01-01", "2026-10-17")
    assert period_from_question("riassunto dell'anno scorso", TODAY) == ("2025-01-01", "2025-12-31")
    assert period_from_question("the last 3 weeks", TODAY) == ("2026-09-26", "2026-10-17")


def test_no_period():
    assert period_from_question("Which open items are overdue?", TODAY) is None
    assert period_from_question("Meeting on 2026-10-03 with Acme", TODAY) is None  # a date is not a year
    assert period_from_question("plans for 2027", TODAY) is None  # never a period after today
