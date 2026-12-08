"""CSV import service for accounts and persons."""
import csv
import io
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.person import Person
from app.models.role import Role


class CSVImportService:
    """Service for importing accounts and persons from CSV file."""

    # Role mapping from CSV columns to role types (PascalCase canonical role names)
    ROLE_MAPPING = {
        "Cross-Manager": "CrossSalesManager",
        "TSL": "SalesProfessional",
        "ATL": "ATL",
        "Data Platform Seller": "DataPlatformSales",
        "AI Tech": "AITechsales",
        "BA Tech": "BusinessAutomationTechsales",
        "Data Tech": "DataTechsales",
        "Security Tech": "SecurityTechsales",
        "Architect": "Architect",
    }

    def __init__(self, db: Session):
        """Initialize CSV import service."""
        self.db = db
        self.persons_cache: Dict[str, Person] = {}  # name::role_type -> Person
        self.roles_cache: Dict[str, Role] = {}  # role name -> Role

    def import_from_file(self, file_path: Path) -> Dict[str, int]:
        """
        Import accounts and persons from CSV file.

        Args:
            file_path: Path to CSV file

        Returns:
            Dictionary with import statistics
        """
        accounts_created = 0
        accounts_updated = 0
        persons_created = 0
        persons_updated = 0

        # Load existing persons into cache
        self._load_persons_cache()

        with open(file_path, "r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                # Skip empty rows or rows without account name
                account_name = row.get("Account", "").strip()
                if not account_name or account_name == "Total":
                    continue

                # Process account
                account, created = self._process_account(row)
                if created:
                    accounts_created += 1
                else:
                    accounts_updated += 1

                # Process persons for this account
                persons_created_count, persons_updated_count = self._process_account_persons(row, account)
                persons_created += persons_created_count
                persons_updated += persons_updated_count

        self.db.commit()

        return {
            "accounts_created": accounts_created,
            "accounts_updated": accounts_updated,
            "persons_created": persons_created,
            "persons_updated": persons_updated,
        }

    def _load_persons_cache(self):
        """Load all existing persons into cache."""
        persons = self.db.query(Person).all()
        for person in persons:
            cache_key = self._get_person_cache_key(person.name, person.role_type)
            self.persons_cache[cache_key] = person

    def _get_person_cache_key(self, name: str, role_type: str) -> str:
        """Get cache key for person."""
        return f"{name}::{role_type}"

    def _process_account(self, row: Dict[str, str]) -> Tuple[Account, bool]:
        """Process a single account row."""
        account_name = row.get("Account", "").strip()
        regional_zuordnung = row.get("Regionale Zuordnung", "").strip() or None

        # Check if account exists
        account = self.db.query(Account).filter(Account.name == account_name).first()

        if account:
            # Update existing account
            account.regional_zuordnung = regional_zuordnung
            created = False
        else:
            # Create new account
            account = Account(name=account_name, regional_zuordnung=regional_zuordnung)
            self.db.add(account)
            self.db.flush()  # Get the ID
            created = True

        return account, created

    def _process_account_persons(self, row: Dict[str, str], account: Account) -> Tuple[int, int]:
        """Process persons for an account.

        Assignment is via the person_accounts join table. Each person carries
        its role via person.role_id; the role is resolved/created by name.
        """
        persons_created = 0
        persons_updated = 0

        # Rebuild the full team for this account from the CSV row.
        assigned_persons: List[Person] = []

        # Process each role column
        for csv_column, role_type in self.ROLE_MAPPING.items():
            person_name = row.get(csv_column, "").strip()

            # Skip if empty or "N.N."
            if not person_name or person_name.upper() == "N.N.":
                continue

            # Get or create person (with role_id resolved by role name)
            person, person_created = self._get_or_create_person(person_name, role_type)
            if person_created:
                persons_created += 1
            else:
                persons_updated += 1

            if person not in assigned_persons:
                assigned_persons.append(person)

        # Replace the account's team with the persons from this row.
        account.assigned_persons = assigned_persons

        return persons_created, persons_updated

    def _get_or_create_role(self, role_name: str) -> Role:
        """Get existing role by name or create it."""
        if role_name in self.roles_cache:
            return self.roles_cache[role_name]

        role = self.db.query(Role).filter(Role.name == role_name).first()
        if not role:
            role = Role(name=role_name)
            self.db.add(role)
            self.db.flush()  # Get the ID
        self.roles_cache[role_name] = role
        return role

    def _get_or_create_person(self, name: str, role_type: str) -> Tuple[Person, bool]:
        """Get existing person or create new one, ensuring role_id is set."""
        cache_key = self._get_person_cache_key(name, role_type)
        role = self._get_or_create_role(role_type)

        if cache_key in self.persons_cache:
            person = self.persons_cache[cache_key]
            if person.role_id is None:
                person.role_id = role.id
            return person, False

        # Check if person exists with this name and role
        person = (
            self.db.query(Person)
            .filter(Person.name == name, Person.role_type == role_type)
            .first()
        )

        if person:
            if person.role_id is None:
                person.role_id = role.id
            self.persons_cache[cache_key] = person
            return person, False

        # Create new person
        person = Person(name=name, role_type=role_type, role_id=role.id)
        self.db.add(person)
        self.db.flush()  # Get the ID
        self.persons_cache[cache_key] = person
        return person, True


# ---------------------------------------------------------------------------------------------
# Mapping wizard: the user chooses which column is what before anything is written.
# ---------------------------------------------------------------------------------------------

MAX_PREVIEW_ROWS = 5
TEXT_FIELDS = {"account": "Account name", "region": "Region", "city": "City", "address": "Address"}


class MappingError(ValueError):
    """The mapping or the file cannot be used (message is shown to the user)."""


def decode_csv(data: bytes) -> str:
    """Text of an uploaded CSV: UTF-8 (with or without BOM), else Windows-1252 (Excel exports)."""
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace")


def read_table(text: str, delimiter: Optional[str] = None) -> Tuple[List[str], List[Dict[str, str]], str]:
    """``(headers, rows, delimiter)``. The delimiter (, ; tab |) is detected when not given."""
    sample = text[:4096]
    if not delimiter:
        try:
            delimiter = csv.Sniffer().sniff(sample, delimiters=",;\t|").delimiter
        except csv.Error:
            delimiter = ","
    reader = csv.DictReader(io.StringIO(text, newline=""), delimiter=delimiter)
    headers = [h.strip() for h in (reader.fieldnames or []) if h is not None and h.strip()]
    if not headers:
        raise MappingError("The file has no header row")
    rows = [{(k or "").strip(): (v or "").strip() for k, v in row.items() if k is not None} for row in reader]
    return headers, rows, delimiter


def suggest_mapping(headers: List[str]) -> Dict[str, Any]:
    """Guess the mapping from the header names (the wizard shows it as a starting point)."""
    lowered = {h: h.lower() for h in headers}

    def find(*needles: str) -> Optional[str]:
        return next((h for h, low in lowered.items() if any(n in low for n in needles)), None)

    mapping: Dict[str, Any] = {
        "account": find("account", "kunde", "customer", "company", "firma", "name"),
        "region": find("region", "zuordnung"),
        "city": find("city", "stadt", "ort"),
        "address": find("address", "adresse", "street", "strasse", "straße"),
        "people": {},
    }
    for header, role in CSVImportService.ROLE_MAPPING.items():
        if header in headers:
            mapping["people"][header] = role
    return mapping


def preview_csv(data: bytes, delimiter: Optional[str] = None) -> Dict[str, Any]:
    headers, rows, used = read_table(decode_csv(data), delimiter)
    return {
        "headers": headers,
        "delimiter": used,
        "row_count": len(rows),
        "sample": rows[:MAX_PREVIEW_ROWS],
        "suggested": suggest_mapping(headers),
        "fields": TEXT_FIELDS,
    }


def import_mapped(db: Session, data: bytes, mapping: Dict[str, Any], delimiter: Optional[str] = None,
                  dry_run: bool = False) -> Dict[str, Any]:
    """Import with an explicit mapping.

    ``mapping``: ``{"account": <column>, "region"/"city"/"address": <column or null>, "people": {<column>: <role name>}}``.
    Accounts are matched by name (existing ones are updated, only for mapped columns), people by name and role;
    a person column that is empty or ``N.N.`` is skipped. ``dry_run`` reports what would be created and writes nothing.
    """
    headers, rows, _ = read_table(decode_csv(data), delimiter)
    account_col = (mapping or {}).get("account")
    if not account_col or account_col not in headers:
        raise MappingError("Choose the column that holds the account name")
    optional = {k: mapping.get(k) for k in ("region", "city", "address") if mapping.get(k)}
    unknown = [c for c in list(optional.values()) + list((mapping.get("people") or {}).keys()) if c not in headers]
    if unknown:
        raise MappingError(f"Columns not in the file: {', '.join(sorted(set(unknown)))}")
    people_cols = {c: (r or "").strip() for c, r in (mapping.get("people") or {}).items() if (r or "").strip()}

    service = CSVImportService(db)
    service._load_persons_cache()
    stats = {"rows": 0, "skipped_rows": 0, "accounts_created": 0, "accounts_updated": 0, "persons_created": 0, "persons_updated": 0}
    seen_accounts: set = set()
    seen_people: set = set()
    attrs = {"region": "regional_zuordnung", "city": "location_city", "address": "location_address"}
    try:
        for row in rows:
            name = row.get(account_col, "").strip()
            if not name or name.lower() == "total":
                stats["skipped_rows"] += 1
                continue
            stats["rows"] += 1
            account = db.query(Account).filter(Account.name == name).first()
            if account is None:
                account = Account(name=name)
                db.add(account)
                db.flush()
                stats["accounts_created"] += 1
            elif name not in seen_accounts:
                stats["accounts_updated"] += 1
            seen_accounts.add(name)
            for key, column in optional.items():
                value = row.get(column, "").strip()
                if value:
                    setattr(account, attrs[key], value)
            team: List[Person] = list(account.assigned_persons)
            for column, role in people_cols.items():
                person_name = row.get(column, "").strip()
                if not person_name or person_name.upper() == "N.N.":
                    continue
                person, created = service._get_or_create_person(person_name, role)
                if (person_name, role) not in seen_people:
                    seen_people.add((person_name, role))
                    stats["persons_created" if created else "persons_updated"] += 1
                if person not in team:
                    team.append(person)
            account.assigned_persons = team
        if dry_run:
            db.rollback()
        else:
            db.commit()
    except Exception:
        db.rollback()
        raise
    stats["dry_run"] = dry_run
    return stats
