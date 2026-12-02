# Bulk-Import CSV Templates

These templates reflect the relational data model of the sales-notes assistant.
They are **documentation / sample data** only — no application code depends on
them. Use them as a starting point for preparing your own import files.

`name` is the **natural key** for every entity. Matching across files (and
against existing DB rows) is done by `name`, so the names referenced in one file
must exist in the file that defines them.

## Import order

Import entities in dependency order so that foreign keys can resolve:

1. `clusters.csv`
2. `roles.csv`
3. `accounts.csv` (references clusters)
4. `people.csv` (references roles)
5. `account_people.csv` (references accounts + people)

## Files, PKs and FKs

- **clusters** (PK `name`)
  - `clusters.csv` — columns: `name,description`
- **roles** (PK `name`)
  - `roles.csv` — columns: `name,description`. The 9 canonical roles:
    `CrossSalesManager, SalesProfessional, ATL, DataPlatformSales, AITechsales,
    DataTechsales, BusinessAutomationTechsales, SecurityTechsales, Architect`.
- **accounts** (PK `name`, FK `cluster` -> `clusters.name`)
  - `accounts.csv` — columns: `name,cluster`
  - In the app a cluster/account relationship is **many-to-many**. For
    simplicity this template assumes **one cluster per row** (the value in the
    `cluster` column). To assign an account to multiple clusters, add one row
    per cluster with the same account `name` (the account is matched by name and
    additional cluster links are added); the template does **not** use a
    comma-separated cluster list.
- **people** (PK `name`, FK `role` -> `roles.name`)
  - `people.csv` — columns: `name,role`. Exactly **one role per person**
    (`Person.role_id` is a single FK). Accounts are assigned separately via
    `account_people.csv`, so a person can be imported with no accounts.
- **account_people** (join: FK `account` -> `accounts.name`, FK `person` ->
  `people.name`)
  - `account_people.csv` — columns: `account,person`. One row per
    account/person link, representing the `person_accounts` many-to-many join.
    Assignment is **bidirectional**: the same link can be created from either
    the account side or the person side in the app.

## Legacy wide format (still supported)

`legacy_wide_format.csv` shows the **existing** wide importer format consumed by
`backend/app/services/csv_import_service.py`. It is **one row per account**, with
each role as its own column holding a person name (or `N.N.` for unassigned):

`Account, Regionale Zuordnung, Cross-Manager, TSL, ATL, Data Platform Seller,
AI Tech, BA Tech, Data Tech, Security Tech, Architect`

The importer maps those column headers to the canonical role names
(`ROLE_MAPPING`), creates/links accounts, roles and people, and builds the
`person_accounts` assignments automatically. This format is still supported by
the current importer — the per-entity templates above are the newer, normalized
alternative.

To load a file in this format, send it to the running backend as an upload
(there is no screen for it any more):

```bash
curl -F "file=@legacy_wide_format.csv" http://localhost:8000/api/import/csv
```

The answer lists how many accounts and people were created or updated; running
the same file again updates instead of duplicating. A UTF-8 file with a byte
order mark (as saved by Excel) is accepted, and files over 5 MB are refused.
