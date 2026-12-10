import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from psycopg.errors import UniqueViolation
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.db import get_db
from myscribe_be.models.folder import Folder
from myscribe_be.models.project import Project
from myscribe_be.schemas.folder import FolderCreate, FolderRead

router = APIRouter(prefix="/api", tags=["folders"])


async def _ensure_project_exists(db: AsyncSession, project_id: uuid.UUID) -> Project:
    project = await db.get(Project, project_id)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found.",
        )
    return project


@router.get("/projects/{project_id}/folders", response_model=list[FolderRead])
async def list_project_folders(
    project_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    parent_id: Annotated[uuid.UUID | None, Query()] = None,
    scope: Annotated[Literal["all", "direct"], Query()] = "all",
) -> list[FolderRead]:
    await _ensure_project_exists(db, project_id)

    stmt = select(Folder).where(Folder.project_id == project_id)
    if parent_id is not None:
        stmt = stmt.where(Folder.parent_id == parent_id)
    elif scope == "direct":
        stmt = stmt.where(Folder.parent_id.is_(None))

    stmt = stmt.order_by(func.lower(Folder.name).asc(), Folder.id.asc())
    result = await db.execute(stmt)
    folders = result.scalars().all()
    return [FolderRead.model_validate(folder) for folder in folders]


@router.post(
    "/projects/{project_id}/folders",
    response_model=FolderRead,
    status_code=status.HTTP_201_CREATED,
)
async def create_folder(
    project_id: uuid.UUID,
    payload: FolderCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> FolderRead:
    await _ensure_project_exists(db, project_id)

    if payload.parent_id is not None:
        parent = await db.get(Folder, payload.parent_id)
        if parent is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Parent Folder not found.",
            )
        if parent.project_id != project_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Parent Folder must belong to the same Project.",
            )

    folder = Folder(
        project_id=project_id,
        parent_id=payload.parent_id,
        name=payload.name,
    )
    db.add(folder)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        if isinstance(exc.orig, UniqueViolation):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A Folder with this name already exists in this location.",
            ) from exc
        raise
    await db.refresh(folder)
    return FolderRead.model_validate(folder)
