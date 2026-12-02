"""
Clusters API Endpoints
======================

REST API endpoints for managing account clusters/groups.

Endpoints:
    GET    /api/clusters              - List all clusters
    POST   /api/clusters              - Create a new cluster
    GET    /api/clusters/{id}         - Get cluster by ID
    PUT    /api/clusters/{id}         - Update cluster
    DELETE /api/clusters/{id}         - Delete cluster
    GET    /api/clusters/{id}/accounts - Get accounts in cluster

Related Files:
    - app/models/cluster.py: Cluster model
    - app/schemas/cluster.py: Pydantic schemas
    - app/models/account.py: Account model with cluster relationship
"""
import logging
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload, selectinload

from app.database import get_db
from app.models.cluster import Cluster as ClusterModel
from app.models.account import Account as AccountModel
from app.schemas.cluster import Cluster, ClusterCreate, ClusterUpdate
from app.schemas.account import AccountSummary
from app.services import archive_service
from app.services.archive_filter import apply_archive_flags, keep_archived_links

router = APIRouter(prefix="/clusters", tags=["clusters"])
logger = logging.getLogger(__name__)


def _out(cluster: ClusterModel, keep_archived_accounts: bool = False) -> Cluster:
    """Response schema; archived accounts are not shown as members unless asked for."""
    schema = Cluster.model_validate(cluster)
    if not keep_archived_accounts and schema.accounts:
        archived = {a.id for a in cluster.accounts if a.archived_at is not None}
        schema.accounts = [a for a in schema.accounts if a.id not in archived]
    return schema


@router.get("", response_model=List[Cluster])
def list_clusters(include_archived: bool = False, archived_only: bool = False, db: Session = Depends(get_db)):
    """List clusters. Archived clusters are hidden unless ``include_archived=true`` (all) or ``archived_only=true``."""
    try:
        query = apply_archive_flags(db.query(ClusterModel), ClusterModel, include_archived, archived_only)
        clusters = query.options(selectinload(ClusterModel.accounts)).order_by(ClusterModel.name).all()
        return [_out(c, include_archived or archived_only) for c in clusters]
    except Exception as e:
        logger.error(f"Error listing clusters: {e}", exc_info=True)
        raise


@router.post("", response_model=Cluster, status_code=201)
def create_cluster(cluster: ClusterCreate, db: Session = Depends(get_db)):
    """Create a new cluster."""
    # Check if cluster with same name already exists
    existing = db.query(ClusterModel).filter(ClusterModel.name == cluster.name).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Cluster with name '{cluster.name}' already exists")
    
    db_cluster = ClusterModel(
        name=cluster.name,
        description=cluster.description,
    )
    db.add(db_cluster)

    # Assign existing accounts if account_ids provided (None = none assigned)
    if cluster.account_ids is not None:
        if cluster.account_ids:
            accounts = db.query(AccountModel).filter(AccountModel.id.in_(cluster.account_ids)).all()
            if len(accounts) != len(set(cluster.account_ids)):
                found_ids = {a.id for a in accounts}
                invalid_ids = set(cluster.account_ids) - found_ids
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid account IDs: {list(invalid_ids)}"
                )
            db_cluster.accounts = accounts
        else:
            db_cluster.accounts = []

    db.commit()
    db.refresh(db_cluster)
    
    return _out(db_cluster)


@router.get("/{cluster_id}", response_model=Cluster)
def get_cluster(cluster_id: int, db: Session = Depends(get_db)):
    """Get cluster by ID."""
    cluster = db.query(ClusterModel).filter(ClusterModel.id == cluster_id).first()
    if not cluster:
        raise HTTPException(status_code=404, detail="Cluster not found")
    
    return _out(cluster, cluster.archived_at is not None)


@router.post("/{cluster_id}/archive", response_model=Cluster)
def archive_cluster(cluster_id: int, db: Session = Depends(get_db)):
    """Archive a cluster: its accounts show as ungrouped, the membership is kept for restore. Idempotent."""
    return _set_archived(cluster_id, True, db)


@router.post("/{cluster_id}/restore", response_model=Cluster)
def restore_cluster(cluster_id: int, db: Session = Depends(get_db)):
    """Bring an archived cluster (and its grouping) back. Idempotent."""
    return _set_archived(cluster_id, False, db)


def _set_archived(cluster_id: int, archived: bool, db: Session):
    cluster = db.query(ClusterModel).filter(ClusterModel.id == cluster_id).first()
    if not cluster:
        raise HTTPException(status_code=404, detail="Cluster not found")
    archive_service.set_archived(db, cluster, archived)
    return _out(cluster, not archived)


@router.put("/{cluster_id}", response_model=Cluster)
def update_cluster(cluster_id: int, cluster_update: ClusterUpdate, db: Session = Depends(get_db)):
    """Update a cluster."""
    cluster = db.query(ClusterModel).filter(ClusterModel.id == cluster_id).first()
    if not cluster:
        raise HTTPException(status_code=404, detail="Cluster not found")
    
    # Check if name is being changed and if new name already exists
    if cluster_update.name and cluster_update.name != cluster.name:
        existing = db.query(ClusterModel).filter(
            ClusterModel.name == cluster_update.name,
            ClusterModel.id != cluster_id
        ).first()
        if existing:
            raise HTTPException(status_code=400, detail=f"Cluster with name '{cluster_update.name}' already exists")
    
    if cluster_update.name is not None:
        cluster.name = cluster_update.name
    if cluster_update.description is not None:
        cluster.description = cluster_update.description

    # Update assigned accounts if account_ids is provided
    # (None = leave unchanged; [] = clear all)
    if cluster_update.account_ids is not None:
        if cluster_update.account_ids:
            accounts = db.query(AccountModel).filter(
                AccountModel.id.in_(cluster_update.account_ids)
            ).all()
            if len(accounts) != len(set(cluster_update.account_ids)):
                found_ids = {a.id for a in accounts}
                invalid_ids = set(cluster_update.account_ids) - found_ids
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid account IDs: {list(invalid_ids)}"
                )
            cluster.accounts = keep_archived_links(cluster.accounts, accounts)
        else:
            cluster.accounts = keep_archived_links(cluster.accounts, [])

    db.commit()
    db.refresh(cluster)
    
    return _out(cluster)


@router.delete("/{cluster_id}", status_code=204)
def delete_cluster(cluster_id: int, db: Session = Depends(get_db)):
    """Delete a cluster."""
    cluster = db.query(ClusterModel).filter(ClusterModel.id == cluster_id).first()
    if not cluster:
        raise HTTPException(status_code=404, detail="Cluster not found")
    
    db.delete(cluster)
    db.commit()
    return None


@router.get("/{cluster_id}/accounts", response_model=List[AccountSummary])
def get_cluster_accounts(cluster_id: int, db: Session = Depends(get_db)):
    """Get all accounts in a cluster."""
    cluster = db.query(ClusterModel).filter(ClusterModel.id == cluster_id).first()
    if not cluster:
        raise HTTPException(status_code=404, detail="Cluster not found")
    
    accounts = db.query(AccountModel).join(AccountModel.clusters).filter(
        ClusterModel.id == cluster_id, AccountModel.archived_at.is_(None)
    ).all()
    
    return accounts
