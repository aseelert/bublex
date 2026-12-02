"""
Database Browser API endpoints for SQLite and Milvus inspection.
Provides read-only access to database contents for debugging and inspection.

Input rules (BL-002): nothing from the request is ever pasted into SQL.
- Table and column names must exist in the live schema (SQLAlchemy inspector)
  and are quoted as identifiers; unknown names give 404 (table/column) or 400 (sort_by).
- ``order`` is ``asc`` or ``desc`` (anything else: 422), ``page`` >= 1, ``limit`` 1..1000,
  ``search`` at most 200 characters; out of range values give 422, never a clamp or a 500.
- ``search`` is a bound LIKE parameter with ``%``, ``_`` and ``\\`` escaped, so it is a
  plain "contains" search.
- BLOB responses carry ``X-Content-Type-Options: nosniff`` and a sandbox CSP.
"""
from fastapi import APIRouter, HTTPException, Query, Response
from sqlalchemy import inspect, text, MetaData, Table
from sqlalchemy.orm import Session
from typing import List, Dict, Any, Literal, Optional
import io
import os
import csv
from pathlib import Path
import re
from PIL import Image
import base64

from ..database import get_db, engine
from ..services.milvus_service import MilvusService

router = APIRouter(prefix="/api/database", tags=["database"])

# Tables to exclude from listing
EXCLUDED_TABLES = {"sqlite_sequence", "sqlite_master", "sqlite_stat1"}

# Maximum rows per query for safety
MAX_ROWS_PER_QUERY = 1000
MAX_PAGE = 1_000_000
MAX_SEARCH_LENGTH = 200
# Milvus refuses offset + limit above this value
MILVUS_MAX_WINDOW = 16384

_BLOB_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
}


def quote_ident(name: str) -> str:
    """Quote a table or column name taken from the live schema as an SQL identifier."""
    return '"' + name.replace('"', '""') + '"'


def escape_like(value: str) -> str:
    """Escape LIKE wildcards so a search term is matched literally (use with ESCAPE '\\')."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _safe_filename(name: str) -> str:
    """Table names come from the schema, but keep only filename-safe characters anyway."""
    return re.sub(r"[^A-Za-z0-9_.-]", "_", name)[:100] or "table"


def require_table(inspector, table_name: str) -> None:
    """404 for unknown tables, 403 for restricted ones."""
    if table_name not in inspector.get_table_names():
        raise HTTPException(status_code=404, detail=f"Table '{table_name}' not found")
    if table_name in EXCLUDED_TABLES:
        raise HTTPException(status_code=403, detail=f"Access to table '{table_name}' is restricted")


def detect_image_blob(data: bytes) -> Optional[Dict[str, Any]]:
    """
    Detect if BLOB data is an image and return metadata.
    
    Args:
        data: Binary data to check
        
    Returns:
        Dict with image info if it's an image, None otherwise
    """
    try:
        img = Image.open(io.BytesIO(data))
        return {
            "is_image": True,
            "format": img.format,
            "width": img.width,
            "height": img.height,
            "size_bytes": len(data),
            "mode": img.mode
        }
    except Exception:
        return None


def blob_to_base64(data: bytes) -> str:
    """Convert BLOB data to base64 string for transmission."""
    return base64.b64encode(data).decode('utf-8')


@router.get("/sqlite/tables")
async def get_sqlite_tables():
    """
    Get list of all user tables in SQLite database with row counts.
    
    Returns:
        List of tables with metadata
    """
    try:
        inspector = inspect(engine)
        tables = []
        
        with Session(engine) as session:
            for table_name in inspector.get_table_names():
                if table_name in EXCLUDED_TABLES:
                    continue
                
                # Get row count
                result = session.execute(text(f"SELECT COUNT(*) FROM {quote_ident(table_name)}"))
                row_count = result.scalar()
                
                # Get column information
                columns = []
                for col in inspector.get_columns(table_name):
                    columns.append({
                        "name": col["name"],
                        "type": str(col["type"]),
                        "nullable": col["nullable"],
                        "primary_key": col.get("primary_key", False)
                    })
                
                tables.append({
                    "name": table_name,
                    "row_count": row_count,
                    "columns": columns
                })
        
        return {"tables": tables}
    
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error fetching tables: {str(e)}")


def _path_size(path: Path) -> Optional[Dict[str, Any]]:
    """Total bytes and file count of a file or folder; None when it does not exist or is unreadable."""
    try:
        if not path.exists():
            return None
        if path.is_file():
            return {"path": str(path), "bytes": path.stat().st_size, "files": 1}
        total = files = 0
        for root, _dirs, names in os.walk(path):
            for n in names:
                try:
                    total += os.path.getsize(os.path.join(root, n))
                    files += 1
                except OSError:
                    pass
        return {"path": str(path), "bytes": total, "files": files}
    except OSError:
        return None


@router.get("/sqlite/stats")
async def get_sqlite_stats():
    """
    Where does the space go? Read-only (no VACUUM, no writes).

    Returns the SQLite file sizes (main, -wal, -shm), page statistics (``freelist_bytes`` is what
    compacting could reclaim), bytes and row count per table with its indexes grouped underneath
    (from the ``dbstat`` virtual table; ``size_source`` is ``"estimate"`` when dbstat is not
    available), the attachment totals of ``note_images`` (by kind, plus the 10 largest, no data) and
    the sizes of the vector store, the backups folder and the migration backups folder.
    """
    try:
        db_file = Path(engine.url.database) if engine.url.database and engine.url.database != ":memory:" else None
        files: Dict[str, int] = {}
        if db_file is not None:
            for suffix, key in (("", "db"), ("-wal", "wal"), ("-shm", "shm")):
                p = Path(str(db_file) + suffix)
                if p.exists():
                    files[key] = p.stat().st_size

        with engine.connect() as conn:
            def pragma(name: str):
                return conn.execute(text(f"PRAGMA {name}")).scalar()

            page_size, page_count, freelist = pragma("page_size"), pragma("page_count"), pragma("freelist_count")
            journal_mode, auto_vacuum = pragma("journal_mode"), pragma("auto_vacuum")

            master = conn.execute(text(
                "SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%'"
            )).fetchall()
            table_names = [m[1] for m in master if m[0] == "table"]
            index_to_table = {m[1]: m[2] for m in master if m[0] == "index"}

            rows: Dict[str, int] = {}
            for t in table_names:
                rows[t] = conn.execute(text(f"SELECT COUNT(*) FROM {quote_ident(t)}")).scalar() or 0

            size_source = "dbstat"
            sizes: Dict[str, int] = {}
            try:
                for name, nbytes in conn.execute(text("SELECT name, SUM(pgsize) FROM dbstat GROUP BY name")).fetchall():
                    sizes[name] = int(nbytes or 0)
            except Exception:
                size_source = "estimate"
                sizes = {}
                total_rows = sum(rows.values()) or 1
                used = max((page_count - freelist) * page_size, 0)
                for t in table_names:
                    sizes[t] = int(used * rows[t] / total_rows)

            tables = []
            for t in table_names:
                idx = [{"name": n, "bytes": sizes.get(n, 0)} for n, tbl in index_to_table.items() if tbl == t and n in sizes]
                idx.sort(key=lambda i: -i["bytes"])
                table_bytes = sizes.get(t, 0)
                index_bytes = sum(i["bytes"] for i in idx)
                tables.append({
                    "name": t, "rows": rows[t], "table_bytes": table_bytes, "index_bytes": index_bytes,
                    "total_bytes": table_bytes + index_bytes, "indexes": idx,
                })
            tables.sort(key=lambda r: -r["total_bytes"])

            attachments = None
            if "note_images" in table_names:
                size_expr = "COALESCE(size_bytes, length(data), 0)"
                by_kind = [
                    {"kind": k, "count": c, "bytes": int(b or 0)}
                    for k, c, b in conn.execute(text(
                        f"SELECT COALESCE(kind, 'image'), COUNT(*), SUM({size_expr}) FROM note_images GROUP BY COALESCE(kind, 'image')"
                    )).fetchall()
                ]
                largest = [
                    {"id": r[0], "name": r[1], "note_id": r[2], "account_id": r[3], "kind": r[4], "bytes": int(r[5] or 0)}
                    for r in conn.execute(text(
                        f"SELECT i.id, COALESCE(i.original_filename, i.filename), i.note_id, n.account_id, COALESCE(i.kind, 'image'), {size_expr} AS sz "
                        "FROM note_images i LEFT JOIN notes n ON n.id = i.note_id ORDER BY sz DESC LIMIT 10"
                    )).fetchall()
                ]
                attachments = {
                    "count": sum(k["count"] for k in by_kind),
                    "total_bytes": sum(k["bytes"] for k in by_kind),
                    "by_kind": by_kind,
                    "largest": largest,
                }

        file_total = sum(files.values())
        table_bytes_all = sum(t["table_bytes"] for t in tables)
        index_bytes_all = sum(t["index_bytes"] for t in tables)
        from ..config import MILVUS_DATA_PATH, BACKUP_DIR
        migration_dir = db_file.parent / "migration-backups" if db_file is not None else None
        return {
            "file": {**files, "total_bytes": file_total, "path": str(db_file) if db_file else ":memory:"},
            "pages": {
                "page_size": page_size, "page_count": page_count, "freelist_count": freelist,
                "freelist_bytes": (freelist or 0) * (page_size or 0),
                "journal_mode": journal_mode, "auto_vacuum": auto_vacuum,
            },
            "size_source": size_source,
            "tables_bytes": table_bytes_all,
            "indexes_bytes": index_bytes_all,
            "tables": tables,
            "attachments": attachments,
            "folders": {
                "vector_store": _path_size(Path(MILVUS_DATA_PATH)),
                "backups": _path_size(Path(BACKUP_DIR)),
                "migration_backups": _path_size(migration_dir) if migration_dir else None,
            },
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error reading storage statistics: {str(e)}")


@router.post("/sqlite/compact")
def compact_sqlite() -> Dict[str, Any]:
    """
    Compact the database (``VACUUM``): takes a verified backup first (``<db dir>/pre-compact-backups``, the two
    newest are kept), rebuilds the file and checkpoints the WAL. Returns the size before and after
    (``db`` + ``wal`` + ``shm`` bytes). 409 when the backup or the free disk space is missing; nothing changes then.
    """
    from ..db_backup import BackupError
    from ..services import storage_maintenance

    try:
        return storage_maintenance.compact_database(engine)
    except BackupError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Compacting failed: {exc}")


@router.get("/sqlite/migration-backups")
def get_migration_backup_plan() -> Dict[str, Any]:
    """The rule for the pre-migration copies, what is kept and what a clean-up would remove. Deletes nothing."""
    from ..services import storage_maintenance

    directory = storage_maintenance.migration_backup_dir(engine)
    if directory is None:
        return {"rule": "", "kept": [], "remove": [], "total_bytes": 0, "remove_bytes": 0}
    return storage_maintenance.plan_migration_backup_cleanup(directory)


@router.post("/sqlite/migration-backups/cleanup")
def cleanup_migration_backups() -> Dict[str, Any]:
    """Delete the migration copies the rule (newest 3 plus anything younger than 14 days) allows; never the newest."""
    from ..services import storage_maintenance

    directory = storage_maintenance.migration_backup_dir(engine)
    if directory is None:
        return {"deleted": [], "deleted_bytes": 0, "rule": ""}
    return storage_maintenance.cleanup_migration_backups(directory)


@router.get("/sqlite/table/{table_name}")
async def get_table_data(
    table_name: str,
    page: int = Query(1, ge=1, le=MAX_PAGE),
    limit: int = Query(50, ge=1, le=MAX_ROWS_PER_QUERY),
    sort_by: Optional[str] = Query(None, max_length=128),
    order: Literal["asc", "desc"] = "asc",
    search: Optional[str] = Query(None, max_length=MAX_SEARCH_LENGTH)
):
    """
    Get paginated data from a specific table.
    
    Args:
        table_name: Name of the table
        page: Page number (1-based)
        limit: Rows per page (1-1000)
        sort_by: Column to sort by (must be a column of the table, else 400)
        order: Sort order (asc/desc, anything else is 422)
        search: Literal 'contains' search over all text columns (max 200 characters)
        
    Returns:
        Table data with pagination info
    """
    try:
        inspector = inspect(engine)
        require_table(inspector, table_name)

        offset = (page - 1) * limit

        # Get schema
        columns = inspector.get_columns(table_name)
        schema = [{"name": col["name"], "type": str(col["type"])} for col in columns]
        column_names = [col["name"] for col in columns]

        if sort_by is not None and sort_by not in column_names:
            raise HTTPException(status_code=400, detail=f"Unknown sort column '{sort_by}'")

        qtable = quote_ident(table_name)
        params: Dict[str, Any] = {}

        with Session(engine) as session:
            # Build base query
            query = f"SELECT * FROM {qtable}"
            count_query = f"SELECT COUNT(*) FROM {qtable}"

            # Add search filter if provided (bound parameter, wildcards escaped)
            if search:
                text_columns = [
                    col["name"] for col in columns
                    if any(k in str(col["type"]).upper() for k in ("TEXT", "CHAR", "CLOB"))
                ]
                if text_columns:
                    conditions = [f"{quote_ident(col)} LIKE :search ESCAPE '\\'" for col in text_columns]
                    where_clause = f" WHERE {' OR '.join(conditions)}"
                    query += where_clause
                    count_query += where_clause
                    params["search"] = f"%{escape_like(search)}%"

            # Add sorting (column validated above, direction is a Literal)
            if sort_by:
                query += f" ORDER BY {quote_ident(sort_by)} {'DESC' if order == 'desc' else 'ASC'}"

            # Add pagination (bound integers)
            query += " LIMIT :limit OFFSET :offset"

            # Execute queries
            result = session.execute(text(query), {**params, "limit": limit, "offset": offset})
            total_rows = session.execute(text(count_query), params).scalar()
            
            # Process rows
            rows = []
            for row in result:
                row_dict = {}
                for idx, col in enumerate(schema):
                    value = row[idx]
                    
                    # Handle BLOB columns
                    if isinstance(value, bytes):
                        image_info = detect_image_blob(value)
                        if image_info:
                            row_dict[col["name"]] = {
                                "type": "image",
                                "info": image_info,
                                "preview_available": True
                            }
                        else:
                            row_dict[col["name"]] = {
                                "type": "blob",
                                "size_bytes": len(value),
                                "preview_available": False
                            }
                    else:
                        row_dict[col["name"]] = value
                
                rows.append(row_dict)
            
            total_pages = (total_rows + limit - 1) // limit
            
            return {
                "table": table_name,
                "schema": schema,
                "data": rows,
                "total_rows": total_rows,
                "page": page,
                "limit": limit,
                "total_pages": total_pages
            }
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error fetching table data: {str(e)}")


@router.get("/sqlite/blob/{table_name}/{row_id}/{column_name}")
async def get_blob_data(table_name: str, row_id: str, column_name: str):
    """
    Get BLOB data from a specific cell.
    
    Args:
        table_name: Name of the table
        row_id: Row ID (can be integer or string/UUID)
        column_name: Name of the BLOB column
        
    Returns:
        Binary data with appropriate Content-Type
    """
    try:
        # Validate table and column (names must exist in the live schema)
        inspector = inspect(engine)
        require_table(inspector, table_name)
        
        columns = {col["name"]: col for col in inspector.get_columns(table_name)}
        if column_name not in columns:
            raise HTTPException(status_code=404, detail=f"Column '{column_name}' not found")
        
        with Session(engine) as session:
            # Try to convert to int if possible, otherwise use as string
            try:
                row_id_value = int(row_id)
            except ValueError:
                row_id_value = row_id
            
            query = text(f'SELECT {quote_ident(column_name)} FROM {quote_ident(table_name)} WHERE "id" = :row_id')
            result = session.execute(query, {"row_id": row_id_value})
            row = result.fetchone()
            
            if not row or row[0] is None:
                raise HTTPException(status_code=404, detail="BLOB data not found")
            
            blob_data = row[0]
            
            # Detect content type
            image_info = detect_image_blob(blob_data)
            if image_info:
                content_type = f"image/{image_info['format'].lower()}"
            else:
                content_type = "application/octet-stream"
            
            return Response(content=blob_data, media_type=content_type, headers=_BLOB_HEADERS)
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error fetching BLOB data: {str(e)}")


@router.get("/sqlite/blob-preview/{table_name}/{row_id}/{column_name}")
async def get_blob_preview(table_name: str, row_id: str, column_name: str):
    """
    Get base64-encoded preview of BLOB data (for images).
    
    Args:
        table_name: Name of the table
        row_id: Row ID (can be integer or string/UUID)
        column_name: Name of the BLOB column
        
    Returns:
        JSON with base64 data and metadata
    """
    try:
        inspector = inspect(engine)
        require_table(inspector, table_name)
        
        # Validate column exists
        columns = {col["name"]: col for col in inspector.get_columns(table_name)}
        if column_name not in columns:
            raise HTTPException(status_code=404, detail=f"Column '{column_name}' not found in table '{table_name}'")
        
        with Session(engine) as session:
            # Try to convert to int if possible, otherwise use as string
            try:
                row_id_value = int(row_id)
            except ValueError:
                row_id_value = row_id
            
            query = text(f'SELECT {quote_ident(column_name)} FROM {quote_ident(table_name)} WHERE "id" = :row_id')
            result = session.execute(query, {"row_id": row_id_value})
            row = result.fetchone()
            
            if not row or row[0] is None:
                raise HTTPException(status_code=404, detail="BLOB data not found")
            
            blob_data = row[0]
            
            # Check if it's actually binary data
            if not isinstance(blob_data, bytes):
                raise HTTPException(status_code=400, detail="Column is not a BLOB")
            
            image_info = detect_image_blob(blob_data)
            
            if not image_info:
                raise HTTPException(status_code=400, detail="BLOB is not an image")
            
            # Create thumbnail for preview (max 400x400)
            img = Image.open(io.BytesIO(blob_data))
            img.thumbnail((400, 400), Image.Resampling.LANCZOS)
            
            # Convert to base64
            buffer = io.BytesIO()
            img.save(buffer, format=image_info['format'])
            preview_base64 = base64.b64encode(buffer.getvalue()).decode('utf-8')
            
            return {
                "preview": f"data:image/{image_info['format'].lower()};base64,{preview_base64}",
                "info": image_info
            }
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error generating preview: {str(e)}")


@router.get("/sqlite/table/{table_name}/export")
async def export_table_csv(table_name: str):
    """
    Export table data to CSV.
    
    Args:
        table_name: Name of the table to export
        
    Returns:
        CSV file download
    """
    try:
        inspector = inspect(engine)
        require_table(inspector, table_name)
        
        with Session(engine) as session:
            # Get all data (limited for safety)
            query = text(f"SELECT * FROM {quote_ident(table_name)} LIMIT :limit")
            result = session.execute(query, {"limit": MAX_ROWS_PER_QUERY})
            
            # Create CSV in memory
            output = io.StringIO()
            writer = csv.writer(output)
            
            # Write header
            writer.writerow(result.keys())
            
            # Write rows (skip BLOB columns)
            for row in result:
                processed_row = []
                for value in row:
                    if isinstance(value, bytes):
                        processed_row.append("[BLOB DATA]")
                    else:
                        processed_row.append(value)
                writer.writerow(processed_row)
            
            csv_content = output.getvalue()
            
            return Response(
                content=csv_content,
                media_type="text/csv",
                headers={
                    "Content-Disposition": f'attachment; filename="{_safe_filename(table_name)}.csv"',
                    "X-Content-Type-Options": "nosniff",
                }
            )
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error exporting table: {str(e)}")


@router.get("/milvus/collections")
async def get_milvus_collections():
    """
    Get list of all Milvus collections with statistics.
    
    Returns:
        List of collections with metadata
    """
    try:
        from pymilvus import connections, utility, Collection, DataType
        import os
        from ..config import MILVUS_DATA_PATH
        
        # Connect to Milvus Lite
        os.makedirs(MILVUS_DATA_PATH, exist_ok=True)
        try:
            connections.connect(
                alias="default",
                uri=f"{MILVUS_DATA_PATH}/milvus_lite.db",
            )
        except Exception:
            pass  # Already connected
        
        collections = []
        collection_names = utility.list_collections()
        
        for name in collection_names:
            collection = Collection(name)
            collection.load()
            
            # Get statistics
            stats = collection.num_entities
            
            # Get schema info
            schema = collection.schema
            fields = []
            dimension = None
            
            for field in schema.fields:
                field_info = {
                    "name": field.name,
                    "type": str(field.dtype),
                    "is_primary": field.is_primary
                }
                
                # Get vector dimension
                if field.dtype == DataType.FLOAT_VECTOR:
                    dimension = field.params.get("dim")
                    field_info["dimension"] = dimension
                
                fields.append(field_info)
            
            collections.append({
                "name": name,
                "num_entities": stats,
                "dimension": dimension,
                "fields": fields
            })
        
        return {"collections": collections}
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error fetching Milvus collections: {str(e)}")


@router.get("/milvus/collection/{collection_name}")
async def get_milvus_collection_data(
    collection_name: str,
    page: int = Query(1, ge=1, le=MAX_PAGE),
    limit: int = Query(50, ge=1, le=MAX_ROWS_PER_QUERY),
    note_id: Optional[int] = None
):
    """
    Get paginated data from a Milvus collection.
    
    Args:
        collection_name: Name of the collection
        page: Page number (1-based)
        limit: Entities per page (1-1000; page * limit at most 16384)
        note_id: Optional filter by note_id
        
    Returns:
        Collection data with pagination info
    """
    if page * limit > MILVUS_MAX_WINDOW:
        raise HTTPException(status_code=400, detail=f"page * limit must not exceed {MILVUS_MAX_WINDOW}")
    try:
        from pymilvus import connections, utility, Collection, DataType
        import os
        from ..config import MILVUS_DATA_PATH
        
        # Connect to Milvus Lite
        os.makedirs(MILVUS_DATA_PATH, exist_ok=True)
        try:
            connections.connect(
                alias="default",
                uri=f"{MILVUS_DATA_PATH}/milvus_lite.db",
            )
        except Exception:
            pass  # Already connected
        
        # Check if collection exists
        if not utility.has_collection(collection_name):
            raise HTTPException(status_code=404, detail=f"Collection '{collection_name}' not found")
        
        collection = Collection(collection_name)
        collection.load()
        
        # Get schema
        schema_fields = []
        for field in collection.schema.fields:
            field_info = {"name": field.name, "type": str(field.dtype)}
            if field.dtype == DataType.FLOAT_VECTOR:
                field_info["dimension"] = field.params.get("dim")
            schema_fields.append(field_info)
        
        # Build query
        offset = (page - 1) * limit
        
        # Query with filter if note_id provided
        if note_id is not None:
            expr = f"note_id == {note_id}"
        else:
            expr = ""
        
        # Get total count
        total_entities = collection.num_entities
        
        # Query data
        if expr:
            results = collection.query(
                expr=expr,
                output_fields=["*"],
                limit=limit,
                offset=offset
            )
        else:
            # For queries without filter, we need to use a different approach
            # Query all with a dummy expression that's always true
            results = collection.query(
                expr="id >= 0",
                output_fields=["*"],
                limit=limit,
                offset=offset
            )
        
        # Process results - truncate embeddings for display
        processed_results = []
        for entity in results:
            processed_entity = {}
            for key, value in entity.items():
                if key == "embedding" and isinstance(value, list):
                    # Show first 5 dimensions + count
                    processed_entity[key] = {
                        "preview": value[:5],
                        "dimension": len(value),
                        "truncated": True
                    }
                else:
                    processed_entity[key] = value
            processed_results.append(processed_entity)
        
        total_pages = (total_entities + limit - 1) // limit
        
        return {
            "collection": collection_name,
            "schema": schema_fields,
            "data": processed_results,
            "total_entities": total_entities,
            "page": page,
            "limit": limit,
            "total_pages": total_pages
        }
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error fetching collection data: {str(e)}")