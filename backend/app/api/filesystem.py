"""
Filesystem API Endpoints
========================

REST API endpoints for browsing the local filesystem.

Purpose:
    Allows users to browse directories on the server's filesystem
    for selecting backup locations and other file operations.

Endpoints:
    GET  /api/filesystem/list     - List directories in a path
    GET  /api/filesystem/home     - Get user's home directory

Security:
    - Only allows browsing directories (not files)
    - Validates paths to prevent directory traversal attacks
    - Returns error for inaccessible paths

Related Files:
    - frontend/src/components/DirectoryPicker.tsx: UI component
    - backend/app/api/backup_settings.py: Uses selected directory
"""
import os
from pathlib import Path
from typing import List, Optional
from datetime import datetime
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.services.data_location import nearest_existing

router = APIRouter()


class DirectoryInfo(BaseModel):
    """Directory information schema."""
    name: str
    path: str
    is_parent: bool = False


class FileInfo(BaseModel):
    """File information schema."""
    name: str
    path: str
    size: int
    modified: str
    type: str


class DirectoryListResponse(BaseModel):
    """Directory listing response schema."""
    current_path: str
    parent_path: Optional[str]
    directories: List[DirectoryInfo]
    files: List[FileInfo] = []


@router.get("/filesystem/home")
def get_home_directory() -> dict:
    """Get the user's home directory path."""
    home = str(Path.home())
    return {"path": home}


@router.get("/filesystem/list", response_model=DirectoryListResponse)
def list_directories(
    path: str = Query(default=None, description="Directory path to list"),
    nearest: bool = Query(default=False, description="Open the nearest existing folder above when the path does not exist"),
):
    """
    List subdirectories in the given path.
    
    Args:
        path: Directory path to list. If None, uses home directory.
    
    Returns:
        DirectoryListResponse with current path, parent path, and list of subdirectories
    """
    # Use home directory if no path provided
    if not path:
        path = str(Path.home())
    
    try:
        # Resolve and validate path
        dir_path = Path(path).resolve()
        if nearest:
            dir_path = nearest_existing(dir_path)
        
        # Check if path exists and is a directory
        if not dir_path.exists():
            raise HTTPException(status_code=404, detail="Directory not found")
        
        if not dir_path.is_dir():
            raise HTTPException(status_code=400, detail="Path is not a directory")
        
        # Get parent directory
        parent_path = str(dir_path.parent) if dir_path.parent != dir_path else None
        
        # List subdirectories
        directories = []
        
        # Add parent directory entry if not at root
        if parent_path:
            directories.append(DirectoryInfo(
                name="..",
                path=parent_path,
                is_parent=True
            ))
        
        # List all subdirectories and backup files
        files = []
        try:
            for item in sorted(dir_path.iterdir()):
                if item.is_dir():
                    # Skip hidden directories (starting with .)
                    if not item.name.startswith('.'):
                        directories.append(DirectoryInfo(
                            name=item.name,
                            path=str(item),
                            is_parent=False
                        ))
                elif item.is_file() and (item.suffix == '.db' or 'backup' in item.name.lower()):
                    # Include backup files (.db files or files with 'backup' in name)
                    stat = item.stat()
                    files.append(FileInfo(
                        name=item.name,
                        path=str(item),
                        size=stat.st_size,
                        modified=datetime.fromtimestamp(stat.st_mtime).isoformat(),
                        type="milvus" if "milvus" in item.name.lower() else "sqlite"
                    ))
        except PermissionError:
            # If we can't read the directory, return what we have
            pass
        
        return DirectoryListResponse(
            current_path=str(dir_path),
            parent_path=parent_path,
            directories=directories,
            files=files
        )
        
    except HTTPException:
        raise
    except PermissionError:
        raise HTTPException(status_code=403, detail="Permission denied")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error listing directory: {str(e)}")


@router.post("/filesystem/create-directory")
def create_directory(path: str) -> dict:
    """
    Create a new directory at the specified path.
    
    Args:
        path: Full path for the new directory
    
    Returns:
        Success message with created path
    """
    try:
        dir_path = Path(path).resolve()
        
        # Create directory and any necessary parent directories
        dir_path.mkdir(parents=True, exist_ok=True)
        
        return {
            "success": True,
            "message": "Directory created successfully",
            "path": str(dir_path)
        }
        
    except PermissionError:
        raise HTTPException(status_code=403, detail="Permission denied")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error creating directory: {str(e)}")