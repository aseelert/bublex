# Database Directory Structure

This directory contains all database files organized by type.

## Structure

```
database/
├── structured/          # Relational databases (SQLite)
│   └── notes.db        # Main application database
│
├── unstructured/       # Vector databases (Milvus)
│   └── milvus_data/    # Milvus Lite data directory
│       └── milvus_lite.db
│
└── backups/            # Automated database backups
    ├── notes_YYYY-MM-DD.db
    └── milvus_lite_YYYY-MM-DD.db
```

## Structured Database (SQLite)

**Location**: `database/structured/notes.db`

Contains relational data:
- Accounts (customer accounts)
- Notes (meeting notes with metadata)
- Persons (contacts)
- Action Items (tasks and follow-ups)
- Product Highlights
- User Preferences
- AI Settings

**Schema**: Managed by SQLAlchemy ORM with automatic migrations on startup.

## Unstructured Database (Milvus)

**Location**: `database/unstructured/milvus_data/`

Vector database for semantic search:
- Note embeddings (1024-dimensional vectors)
- Generated using `mxbai-embed-large` model via Ollama
- Enables similarity search and AI-powered note retrieval

**Collection**: `notes_embeddings`

## Backups

**Location**: `database/backups/`

Automated daily backups:
- **Retention**: 7 days (configurable via `BACKUP_RETENTION_DAYS`)
- **Schedule**: 2:00 AM daily (configurable via `BACKUP_TIME`)
- **Format**: `{database_name}_YYYY-MM-DD.db`

### Manual Backup

```bash
python -m backend.scripts.backup_databases
```

### Restore from Backup

```bash
# Stop the application first
cp database/backups/notes_2026-01-30.db database/structured/notes.db
cp database/backups/milvus_lite_2026-01-30.db database/unstructured/milvus_data/milvus_lite.db
```

## Configuration

Database paths are configured in `backend/app/config.py`:

```python
DATABASE_URL = "sqlite:///database/structured/notes.db"
MILVUS_DATA_PATH = "database/unstructured/milvus_data"
BACKUP_DIR = "database/backups"
```

Override via environment variables:
```bash
export DATABASE_URL="sqlite:///path/to/custom.db"
export MILVUS_DATA_PATH="/path/to/milvus"
export BACKUP_DIR="/path/to/backups"
```

## Development

For testing, use in-memory SQLite:
```python
TEST_DATABASE_URL = "sqlite:///:memory:"
```

## Maintenance

### Vacuum SQLite Database
```bash
sqlite3 database/structured/notes.db "VACUUM;"
```

### Check Database Size
```bash
du -sh database/structured/notes.db
du -sh database/unstructured/milvus_data/
```

### Rebuild Milvus Index
```bash
./scripts/rebuild_milvus.sh
```

## Security Notes

- Databases contain sensitive customer data
- Ensure proper file permissions (600 for database files)
- Backups should be stored securely
- Consider encryption for production deployments
- Database files are excluded from git (see `.gitignore`)

## Related Documentation

- `docs/SETUP_INSTRUCTIONS.md` - Initial setup
- `docs/DATABASE_BROWSER_FEATURE.md` - Database browser tool
- `backend/app/database.py` - Database connection management
- `backend/scripts/backup_databases.py` - Backup automation