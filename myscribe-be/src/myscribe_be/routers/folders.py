import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, literal, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from myscribe_be.db import get_db
from myscribe_be.models.folder import Folder
from myscribe_be.routers._common import commit_or_409, get_project_or_404
from myscribe_be.schemas.folder import (
    FolderBreadcrumb,
    FolderCreate,
    FolderDetail,
    FolderRead,
    FolderUpdate,
)

router = APIRouter(prefix="/api", tags=["folders"])

DUPLICATE_FOLDER_NAME_DETAIL = "A Folder with this name already exists in this location."


async def _get_folder_or_404(db: AsyncSession, folder_id: uuid.UUID) -> Folder:
    folder = await db.get(Folder, folder_id)
    if folder is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Folder not found.",
        )
    return folder


@router.get("/projects/{project_id}/folders", response_model=list[FolderRead])
async def list_project_folders(
    project_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    parent_id: Annotated[uuid.UUID | None, Query()] = None,
    scope: Annotated[Literal["all", "direct"], Query()] = "all",
) -> list[FolderRead]:
    await get_project_or_404(db, project_id)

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
    await get_project_or_404(db, project_id)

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
    await commit_or_409(db, DUPLICATE_FOLDER_NAME_DETAIL)
    await db.refresh(folder)
    return FolderRead.model_validate(folder)


@router.get("/folders/{folder_id}", response_model=FolderDetail)
async def get_folder(
    folder_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> FolderDetail:
    folder = await _get_folder_or_404(db, folder_id)

    ancestors_cte = (
        select(
            Folder.id,
            Folder.parent_id,
            Folder.name,
            literal(0).label("depth"),
        )
        .where(Folder.id == folder_id)
        .cte(name="ancestors", recursive=True)
    )
    parent_alias = aliased(Folder)
    ancestors_cte = ancestors_cte.union_all(
        select(
            parent_alias.id,
            parent_alias.parent_id,
            parent_alias.name,
            (ancestors_cte.c.depth + 1).label("depth"),
        ).join(ancestors_cte, parent_alias.id == ancestors_cte.c.parent_id)
    )
    breadcrumbs_stmt = select(ancestors_cte.c.id, ancestors_cte.c.name).order_by(
        ancestors_cte.c.depth.desc()
    )
    breadcrumbs_rows = (await db.execute(breadcrumbs_stmt)).all()
    breadcrumbs = [FolderBreadcrumb(id=row.id, name=row.name) for row in breadcrumbs_rows]

    children_stmt = (
        select(Folder)
        .where(Folder.parent_id == folder_id)
        .order_by(func.lower(Folder.name).asc(), Folder.id.asc())
    )
    children = (await db.execute(children_stmt)).scalars().all()

    return FolderDetail(
        id=folder.id,
        project_id=folder.project_id,
        parent_id=folder.parent_id,
        name=folder.name,
        created_at=folder.created_at,
        updated_at=folder.updated_at,
        breadcrumbs=breadcrumbs,
        folders=[FolderRead.model_validate(child) for child in children],
    )


@router.patch("/folders/{folder_id}", response_model=FolderRead)
async def update_folder(
    folder_id: uuid.UUID,
    payload: FolderUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> FolderRead:
    folder = await _get_folder_or_404(db, folder_id)

    if "parent_id" in payload.model_fields_set:
        target_parent_id = payload.parent_id
        if target_parent_id is not None:
            if target_parent_id == folder.id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot move a Folder into itself or one of its descendants.",
                )

            target_parent = await db.get(Folder, target_parent_id)
            if target_parent is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Parent Folder not found.",
                )
            if target_parent.project_id != folder.project_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Parent Folder must belong to the same Project.",
                )

            ancestors_cte = (
                select(Folder.id, Folder.parent_id)
                .where(Folder.id == target_parent_id)
                .cte(name="target_ancestors", recursive=True)
            )
            parent_alias = aliased(Folder)
            ancestors_cte = ancestors_cte.union_all(
                select(parent_alias.id, parent_alias.parent_id).join(
                    ancestors_cte, parent_alias.id == ancestors_cte.c.parent_id
                )
            )
            cycle_hit = await db.scalar(
                select(ancestors_cte.c.id).where(ancestors_cte.c.id == folder.id).limit(1)
            )
            if cycle_hit is not None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot move a Folder into itself or one of its descendants.",
                )

        folder.parent_id = target_parent_id

    if "name" in payload.model_fields_set and payload.name is not None:
        folder.name = payload.name

    await commit_or_409(db, DUPLICATE_FOLDER_NAME_DETAIL)
    await db.refresh(folder)
    return FolderRead.model_validate(folder)


@router.delete("/folders/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_folder(
    folder_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    folder = await _get_folder_or_404(db, folder_id)
    await db.delete(folder)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
