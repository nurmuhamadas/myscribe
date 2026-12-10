import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from psycopg.errors import UniqueViolation
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.db import get_db
from myscribe_be.models.folder import Folder
from myscribe_be.models.project import Project
from myscribe_be.schemas.project import ProjectCreate, ProjectRead, ProjectUpdate

router = APIRouter(prefix="/api/projects", tags=["projects"])


def _to_project_read(project: Project, *, folder_count: int = 0) -> ProjectRead:
    return ProjectRead(
        id=project.id,
        name=project.name,
        description=project.description,
        folder_count=folder_count,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


@router.get("", response_model=list[ProjectRead])
async def list_projects(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[ProjectRead]:
    folder_counts = (
        select(
            Folder.project_id.label("project_id"),
            func.count(Folder.id).label("folder_count"),
        )
        .group_by(Folder.project_id)
        .subquery()
    )
    stmt = (
        select(
            Project,
            func.coalesce(folder_counts.c.folder_count, 0).label("folder_count"),
        )
        .outerjoin(folder_counts, Project.id == folder_counts.c.project_id)
        .order_by(func.lower(Project.name).asc(), Project.id.asc())
    )
    result = await db.execute(stmt)
    return [
        _to_project_read(project, folder_count=folder_count)
        for project, folder_count in result.all()
    ]


@router.post("", response_model=ProjectRead, status_code=status.HTTP_201_CREATED)
async def create_project(
    payload: ProjectCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ProjectRead:
    project = Project(name=payload.name, description=payload.description)
    db.add(project)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        if isinstance(exc.orig, UniqueViolation):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A Project with this name already exists.",
            ) from exc
        raise
    await db.refresh(project)
    return _to_project_read(project, folder_count=0)


async def _get_project_or_404(db: AsyncSession, project_id: uuid.UUID) -> Project:
    project = await db.get(Project, project_id)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found.",
        )
    return project


async def _count_project_folders(db: AsyncSession, project_id: uuid.UUID) -> int:
    count = await db.scalar(select(func.count(Folder.id)).where(Folder.project_id == project_id))
    return int(count or 0)


@router.get("/{project_id}", response_model=ProjectRead)
async def get_project(
    project_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ProjectRead:
    folder_counts = (
        select(
            Folder.project_id.label("project_id"),
            func.count(Folder.id).label("folder_count"),
        )
        .where(Folder.project_id == project_id)
        .group_by(Folder.project_id)
        .subquery()
    )
    stmt = (
        select(
            Project,
            func.coalesce(folder_counts.c.folder_count, 0).label("folder_count"),
        )
        .outerjoin(folder_counts, Project.id == folder_counts.c.project_id)
        .where(Project.id == project_id)
    )
    row = (await db.execute(stmt)).one_or_none()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found.",
        )
    project, folder_count = row
    return _to_project_read(project, folder_count=folder_count)


@router.patch("/{project_id}", response_model=ProjectRead)
async def update_project(
    project_id: uuid.UUID,
    payload: ProjectUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ProjectRead:
    project = await _get_project_or_404(db, project_id)
    if "name" in payload.model_fields_set and payload.name is not None:
        project.name = payload.name
    if "description" in payload.model_fields_set:
        project.description = payload.description
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        if isinstance(exc.orig, UniqueViolation):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A Project with this name already exists.",
            ) from exc
        raise
    await db.refresh(project)
    folder_count = await _count_project_folders(db, project.id)
    return _to_project_read(project, folder_count=folder_count)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project(
    project_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    project = await _get_project_or_404(db, project_id)
    await db.delete(project)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
