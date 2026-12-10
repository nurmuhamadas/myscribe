import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.db import get_db
from myscribe_be.models.folder import Folder
from myscribe_be.models.item import Item
from myscribe_be.models.project import Project
from myscribe_be.routers._common import (
    cancel_worker_items,
    commit_or_409,
    delete_audio_source_files,
    get_project_or_404,
)
from myscribe_be.schemas.project import ProjectCreate, ProjectRead, ProjectUpdate

router = APIRouter(prefix="/api/projects", tags=["projects"])

DUPLICATE_PROJECT_NAME_DETAIL = "A Project with this name already exists."


def _to_project_read(
    project: Project,
    *,
    folder_count: int = 0,
    item_count: int = 0,
) -> ProjectRead:
    return ProjectRead(
        id=project.id,
        name=project.name,
        description=project.description,
        folder_count=folder_count,
        item_count=item_count,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


def _project_with_counts_query(
    project_id: uuid.UUID | None = None,
) -> Select[tuple[Project, int, int]]:
    folder_counts_stmt = select(
        Folder.project_id.label("project_id"),
        func.count(Folder.id).label("folder_count"),
    )
    item_counts_stmt = select(
        Item.project_id.label("project_id"),
        func.count(Item.id).label("item_count"),
    )
    if project_id is not None:
        folder_counts_stmt = folder_counts_stmt.where(Folder.project_id == project_id)
        item_counts_stmt = item_counts_stmt.where(Item.project_id == project_id)
    folder_counts = folder_counts_stmt.group_by(Folder.project_id).subquery()
    item_counts = item_counts_stmt.group_by(Item.project_id).subquery()

    stmt = (
        select(
            Project,
            func.coalesce(folder_counts.c.folder_count, 0).label("folder_count"),
            func.coalesce(item_counts.c.item_count, 0).label("item_count"),
        )
        .outerjoin(folder_counts, Project.id == folder_counts.c.project_id)
        .outerjoin(item_counts, Project.id == item_counts.c.project_id)
    )

    if project_id is not None:
        return stmt.where(Project.id == project_id)
    return stmt.order_by(func.lower(Project.name).asc(), Project.id.asc())


@router.get("", response_model=list[ProjectRead])
async def list_projects(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[ProjectRead]:
    result = await db.execute(_project_with_counts_query())
    return [
        _to_project_read(project, folder_count=folder_count, item_count=item_count)
        for project, folder_count, item_count in result.all()
    ]


@router.post("", response_model=ProjectRead, status_code=status.HTTP_201_CREATED)
async def create_project(
    payload: ProjectCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ProjectRead:
    project = Project(name=payload.name, description=payload.description)
    db.add(project)
    await commit_or_409(db, DUPLICATE_PROJECT_NAME_DETAIL)
    await db.refresh(project)
    return _to_project_read(project, folder_count=0, item_count=0)


@router.get("/{project_id}", response_model=ProjectRead)
async def get_project(
    project_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ProjectRead:
    row = (await db.execute(_project_with_counts_query(project_id))).one_or_none()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found.",
        )
    project, folder_count, item_count = row
    return _to_project_read(project, folder_count=folder_count, item_count=item_count)


@router.patch("/{project_id}", response_model=ProjectRead)
async def update_project(
    project_id: uuid.UUID,
    payload: ProjectUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ProjectRead:
    project = await get_project_or_404(db, project_id)
    if "name" in payload.model_fields_set and payload.name is not None:
        project.name = payload.name
    if "description" in payload.model_fields_set:
        project.description = payload.description
    await commit_or_409(db, DUPLICATE_PROJECT_NAME_DETAIL)
    await db.refresh(project)
    row = (await db.execute(_project_with_counts_query(project.id))).one()
    updated_project, folder_count, item_count = row
    return _to_project_read(
        updated_project,
        folder_count=folder_count,
        item_count=item_count,
    )


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project(
    project_id: uuid.UUID,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    project = await get_project_or_404(db, project_id)
    affected_items = (
        await db.execute(
            select(Item.id, Item.audio_storage_path).where(Item.project_id == project.id)
        )
    ).all()
    await db.delete(project)
    cancel_worker_items(request, [row.id for row in affected_items])
    await db.commit()
    delete_audio_source_files(request, [row.audio_storage_path for row in affected_items])
    return Response(status_code=status.HTTP_204_NO_CONTENT)
