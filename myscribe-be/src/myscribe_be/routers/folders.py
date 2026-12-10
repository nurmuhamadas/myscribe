import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from myscribe_be.db import get_db
from myscribe_be.models.folder import Folder
from myscribe_be.models.item import Item
from myscribe_be.routers._common import (
    cancel_worker_items,
    commit_or_409,
    delete_audio_source_files,
    get_folder_breadcrumbs,
    get_folder_or_404,
    get_project_or_404,
)
from myscribe_be.schemas.folder import (
    FolderCreate,
    FolderDetail,
    FolderRead,
    FolderUpdate,
)

router = APIRouter(prefix="/api", tags=["folders"])

DUPLICATE_FOLDER_NAME_DETAIL = "A Folder with this name already exists in this location."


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
    folder = await get_folder_or_404(db, folder_id)

    breadcrumbs = await get_folder_breadcrumbs(db, folder.id)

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
    folder = await get_folder_or_404(db, folder_id)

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
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    folder = await get_folder_or_404(db, folder_id)

    descendants_cte = (
        select(Folder.id)
        .where(Folder.id == folder.id)
        .cte(name="folder_descendants", recursive=True)
    )
    child_alias = aliased(Folder)
    descendants_cte = descendants_cte.union_all(
        select(child_alias.id).join(descendants_cte, child_alias.parent_id == descendants_cte.c.id)
    )
    affected_items = (
        await db.execute(
            select(Item.id, Item.audio_storage_path).where(
                Item.folder_id.in_(select(descendants_cte.c.id))
            )
        )
    ).all()

    await db.delete(folder)
    cancel_worker_items(request, [row.id for row in affected_items])
    await db.commit()
    delete_audio_source_files(request, [row.audio_storage_path for row in affected_items])
    return Response(status_code=status.HTTP_204_NO_CONTENT)
