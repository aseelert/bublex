"""CSV import service for accounts and persons."""
import csv
from pathlib import Path
from typing import Dict, List, Optional, Tuple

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
