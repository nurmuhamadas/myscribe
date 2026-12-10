import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.models.folder import Folder


async def _create_project(async_client: AsyncClient, name: str) -> dict:
    response = await async_client.post("/api/projects", json={"name": name})
    assert response.status_code == 201
    return response.json()


@pytest.mark.integration
async def test_list_project_folders_returns_empty_and_404_for_missing_project(
    async_client: AsyncClient,
) -> None:
    project = await _create_project(async_client, "Podcast")

    response = await async_client.get(f"/api/projects/{project['id']}/folders")
    assert response.status_code == 200
    assert response.json() == []

    missing_response = await async_client.get(f"/api/projects/{uuid.uuid4()}/folders")
    assert missing_response.status_code == 404
    assert "not found" in missing_response.json()["detail"].lower()


@pytest.mark.integration
async def test_create_folder_trims_whitespace_allows_slashes_and_supports_nesting(
    async_client: AsyncClient,
) -> None:
    project = await _create_project(async_client, "Research")

    root_response = await async_client.post(
        f"/api/projects/{project['id']}/folders",
        json={"name": "  2026/04 Interviews  "},
    )
    assert root_response.status_code == 201
    root_folder = root_response.json()
    uuid.UUID(root_folder["id"])
    assert root_folder["project_id"] == project["id"]
    assert root_folder["parent_id"] is None
    assert root_folder["name"] == "2026/04 Interviews"
    assert root_folder["created_at"]
    assert root_folder["updated_at"]

    child_response = await async_client.post(
        f"/api/projects/{project['id']}/folders",
        json={"name": "  Follow-ups/Raw  ", "parent_id": root_folder["id"]},
    )
    assert child_response.status_code == 201
    child_folder = child_response.json()
    assert child_folder["project_id"] == project["id"]
    assert child_folder["parent_id"] == root_folder["id"]
    assert child_folder["name"] == "Follow-ups/Raw"

    # Full project list
    all_response = await async_client.get(f"/api/projects/{project['id']}/folders")
    assert all_response.status_code == 200
    assert [f["name"] for f in all_response.json()] == [
        "2026/04 Interviews",
        "Follow-ups/Raw",
    ]

    # Direct root children
    direct_root = await async_client.get(
        f"/api/projects/{project['id']}/folders",
        params={"scope": "direct"},
    )
    assert direct_root.status_code == 200
    assert [f["name"] for f in direct_root.json()] == ["2026/04 Interviews"]

    # Direct children of a parent folder
    direct_children = await async_client.get(
        f"/api/projects/{project['id']}/folders",
        params={"parent_id": root_folder["id"]},
    )
    assert direct_children.status_code == 200
    assert [f["name"] for f in direct_children.json()] == ["Follow-ups/Raw"]


@pytest.mark.integration
async def test_list_project_folders_sorts_alphabetically_case_insensitively(
    async_client: AsyncClient,
) -> None:
    project = await _create_project(async_client, "Sorting Project")
    for name in ["zebra", "Alpha", "beta", "aardvark"]:
        res = await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": name},
        )
        assert res.status_code == 201

    response = await async_client.get(f"/api/projects/{project['id']}/folders")
    assert response.status_code == 200
    assert [f["name"] for f in response.json()] == [
        "aardvark",
        "Alpha",
        "beta",
        "zebra",
    ]


@pytest.mark.integration
@pytest.mark.parametrize("invalid_name", ["", "   ", "\t\n ", "a" * 256])
async def test_create_folder_rejects_invalid_name_with_422(
    async_client: AsyncClient,
    invalid_name: str,
) -> None:
    project = await _create_project(async_client, "Validation Project")

    response = await async_client.post(
        f"/api/projects/{project['id']}/folders",
        json={"name": invalid_name},
    )
    assert response.status_code == 422


@pytest.mark.integration
async def test_create_folder_accepts_255_char_name(
    async_client: AsyncClient,
) -> None:
    project = await _create_project(async_client, "Max Length Project")
    max_name = "x" * 255

    response = await async_client.post(
        f"/api/projects/{project['id']}/folders",
        json={"name": f"  {max_name}  "},
    )
    assert response.status_code == 201
    assert response.json()["name"] == max_name


@pytest.mark.integration
async def test_create_folder_enforces_sibling_uniqueness_and_allows_reuse_across_branches(
    async_client: AsyncClient,
) -> None:
    project_a = await _create_project(async_client, "Project A")
    project_b = await _create_project(async_client, "Project B")

    root_a = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "Interviews"},
    )
    assert root_a.status_code == 201
    root_a_id = root_a.json()["id"]

    # Duplicate root sibling (case-insensitive + whitespace) -> 409
    dup_root = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "  interviews  "},
    )
    assert dup_root.status_code == 409
    assert "already exists" in dup_root.json()["detail"].lower()

    # Same name in different Project -> allowed
    root_b = await async_client.post(
        f"/api/projects/{project_b['id']}/folders",
        json={"name": "Interviews"},
    )
    assert root_b.status_code == 201

    # Same name under a child parent -> allowed
    child = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "Interviews", "parent_id": root_a_id},
    )
    assert child.status_code == 201

    # Duplicate child sibling (case-insensitive) -> 409
    dup_child = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "INTERVIEWS", "parent_id": root_a_id},
    )
    assert dup_child.status_code == 409
    assert "already exists" in dup_child.json()["detail"].lower()


@pytest.mark.integration
async def test_create_folder_rejects_missing_project_missing_parent_and_cross_project_parent(
    async_client: AsyncClient,
) -> None:
    # Missing project -> 404
    missing_proj = await async_client.post(
        f"/api/projects/{uuid.uuid4()}/folders",
        json={"name": "Notes"},
    )
    assert missing_proj.status_code == 404

    project_a = await _create_project(async_client, "Project Alpha")
    project_b = await _create_project(async_client, "Project Beta")

    # Missing parent_id -> 404
    missing_parent = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "Child", "parent_id": str(uuid.uuid4())},
    )
    assert missing_parent.status_code == 404

    # Cross-project parent_id -> 400
    folder_in_a = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "Alpha Root"},
    )
    assert folder_in_a.status_code == 201

    cross_project = await async_client.post(
        f"/api/projects/{project_b['id']}/folders",
        json={"name": "Intruder", "parent_id": folder_in_a.json()["id"]},
    )
    assert cross_project.status_code in (400, 404, 422)


@pytest.mark.integration
async def test_db_composite_fk_prevents_cross_project_parenting(
    async_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    project_a = await _create_project(async_client, "DB Project A")
    project_b = await _create_project(async_client, "DB Project B")

    folder_a_res = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "Parent In A"},
    )
    assert folder_a_res.status_code == 201
    folder_a_id = uuid.UUID(folder_a_res.json()["id"])

    invalid_folder = Folder(
        project_id=uuid.UUID(project_b["id"]),
        parent_id=folder_a_id,
        name="Cross Project Child",
    )
    db_session.add(invalid_folder)
    with pytest.raises(IntegrityError):
        await db_session.flush()
    await db_session.rollback()


@pytest.mark.integration
async def test_projects_endpoints_return_live_folder_count_across_all_depths(
    async_client: AsyncClient,
) -> None:
    project_a = await _create_project(async_client, "Alpha Project")
    project_b = await _create_project(async_client, "Beta Project")

    root = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "Root 1"},
    )
    assert root.status_code == 201
    root_id = root.json()["id"]

    child = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "Child 1", "parent_id": root_id},
    )
    assert child.status_code == 201

    grandchild = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "Grandchild 1", "parent_id": child.json()["id"]},
    )
    assert grandchild.status_code == 201

    # GET /api/projects
    list_res = await async_client.get("/api/projects")
    assert list_res.status_code == 200
    by_name = {p["name"]: p["folder_count"] for p in list_res.json()}
    assert by_name == {"Alpha Project": 3, "Beta Project": 0}

    # GET /api/projects/{project_id}
    get_a = await async_client.get(f"/api/projects/{project_a['id']}")
    assert get_a.status_code == 200
    assert get_a.json()["folder_count"] == 3

    get_b = await async_client.get(f"/api/projects/{project_b['id']}")
    assert get_b.status_code == 200
    assert get_b.json()["folder_count"] == 0

    # PATCH /api/projects/{project_id} also preserves live folder_count
    patch_a = await async_client.patch(
        f"/api/projects/{project_a['id']}",
        json={"description": "Updated"},
    )
    assert patch_a.status_code == 200
    assert patch_a.json()["folder_count"] == 3


@pytest.mark.integration
async def test_deleting_project_cascade_deletes_all_folders(
    async_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    project = await _create_project(async_client, "Cascade Project")
    root = await async_client.post(
        f"/api/projects/{project['id']}/folders",
        json={"name": "Root"},
    )
    assert root.status_code == 201
    child = await async_client.post(
        f"/api/projects/{project['id']}/folders",
        json={"name": "Child", "parent_id": root.json()["id"]},
    )
    assert child.status_code == 201

    delete_res = await async_client.delete(f"/api/projects/{project['id']}")
    assert delete_res.status_code == 204

    remaining_count = await db_session.scalar(
        select(func.count(Folder.id)).where(Folder.project_id == uuid.UUID(project["id"]))
    )
    assert remaining_count == 0


@pytest.mark.integration
async def test_get_folder_returns_details_breadcrumbs_sorted_children_and_404_when_missing(
    async_client: AsyncClient,
) -> None:
    missing_res = await async_client.get(f"/api/folders/{uuid.uuid4()}")
    assert missing_res.status_code == 404
    assert "not found" in missing_res.json()["detail"].lower()

    project = await _create_project(async_client, "Detail Project")
    root_res = await async_client.post(
        f"/api/projects/{project['id']}/folders",
        json={"name": "Interviews"},
    )
    assert root_res.status_code == 201
    root = root_res.json()

    for child_name in ["zebra", "Alpha", "beta"]:
        res = await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": child_name, "parent_id": root["id"]},
        )
        assert res.status_code == 201

    detail_res = await async_client.get(f"/api/folders/{root['id']}")
    assert detail_res.status_code == 200
    detail = detail_res.json()

    assert detail["id"] == root["id"]
    assert detail["project_id"] == project["id"]
    assert detail["parent_id"] is None
    assert detail["name"] == "Interviews"
    assert detail["created_at"]
    assert detail["updated_at"]
    assert detail["breadcrumbs"] == [{"id": root["id"], "name": "Interviews"}]
    assert [child["name"] for child in detail["folders"]] == ["Alpha", "beta", "zebra"]


@pytest.mark.integration
async def test_get_folder_deeply_nested_breadcrumbs_and_direct_children_only(
    async_client: AsyncClient,
) -> None:
    project_a = await _create_project(async_client, "Deep Project A")
    project_b = await _create_project(async_client, "Deep Project B")

    level1 = (
        await async_client.post(
            f"/api/projects/{project_a['id']}/folders",
            json={"name": "2026"},
        )
    ).json()
    level2 = (
        await async_client.post(
            f"/api/projects/{project_a['id']}/folders",
            json={"name": "Q2", "parent_id": level1["id"]},
        )
    ).json()
    level3 = (
        await async_client.post(
            f"/api/projects/{project_a['id']}/folders",
            json={"name": "Interviews", "parent_id": level2["id"]},
        )
    ).json()
    level4 = (
        await async_client.post(
            f"/api/projects/{project_a['id']}/folders",
            json={"name": "Raw", "parent_id": level3["id"]},
        )
    ).json()

    # Sibling of level3 with same name reused at another level and in another project
    notes_under_l2 = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "notes", "parent_id": level2["id"]},
    )
    assert notes_under_l2.status_code == 201

    notes_under_l3 = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "Notes", "parent_id": level3["id"]},
    )
    assert notes_under_l3.status_code == 201

    notes_in_project_b = await async_client.post(
        f"/api/projects/{project_b['id']}/folders",
        json={"name": "Notes"},
    )
    assert notes_in_project_b.status_code == 201

    # Duplicate sibling under nested parent -> 409 Conflict
    dup_under_l3 = await async_client.post(
        f"/api/projects/{project_a['id']}/folders",
        json={"name": "  NOTES  ", "parent_id": level3["id"]},
    )
    assert dup_under_l3.status_code == 409

    # Level 3 detail: breadcrumbs level1 -> level2 -> level3; direct children only
    l3_detail = (await async_client.get(f"/api/folders/{level3['id']}")).json()
    assert l3_detail["parent_id"] == level2["id"]
    assert l3_detail["breadcrumbs"] == [
        {"id": level1["id"], "name": "2026"},
        {"id": level2["id"], "name": "Q2"},
        {"id": level3["id"], "name": "Interviews"},
    ]
    assert [child["name"] for child in l3_detail["folders"]] == ["Notes", "Raw"]

    # Level 4 leaf detail: breadcrumbs are level1 -> level2 -> level3 -> level4; no children
    l4_detail = (await async_client.get(f"/api/folders/{level4['id']}")).json()
    assert l4_detail["breadcrumbs"] == [
        {"id": level1["id"], "name": "2026"},
        {"id": level2["id"], "name": "Q2"},
        {"id": level3["id"], "name": "Interviews"},
        {"id": level4["id"], "name": "Raw"},
    ]
    assert l4_detail["folders"] == []


@pytest.mark.integration
async def test_patch_folder_renames_trims_allows_slashes_preserves_parent_and_validates(
    async_client: AsyncClient,
) -> None:
    # Missing folder -> 404
    missing_res = await async_client.patch(
        f"/api/folders/{uuid.uuid4()}",
        json={"name": "New Name"},
    )
    assert missing_res.status_code == 404
    assert "not found" in missing_res.json()["detail"].lower()

    project = await _create_project(async_client, "Rename Project")
    parent = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Parent"},
        )
    ).json()
    child = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Old Name", "parent_id": parent["id"]},
        )
    ).json()

    # Rename trims whitespace, allows `/`, preserves parent_id when omitted
    rename_res = await async_client.patch(
        f"/api/folders/{child['id']}",
        json={"name": "  2026/04 Updated  "},
    )
    assert rename_res.status_code == 200
    renamed = rename_res.json()
    assert renamed["id"] == child["id"]
    assert renamed["project_id"] == project["id"]
    assert renamed["parent_id"] == parent["id"]
    assert renamed["name"] == "2026/04 Updated"

    # Casing-only / no-op rename in place is allowed
    casing_res = await async_client.patch(
        f"/api/folders/{child['id']}",
        json={"name": "2026/04 UPDATED"},
    )
    assert casing_res.status_code == 200
    assert casing_res.json()["name"] == "2026/04 UPDATED"

    # Invalid names (empty, whitespace-only, >255 chars, explicit null) -> 422
    for invalid_name in ["", "   ", "x" * 256, None]:
        bad_res = await async_client.patch(
            f"/api/folders/{child['id']}",
            json={"name": invalid_name},
        )
        assert bad_res.status_code == 422


@pytest.mark.integration
async def test_patch_folder_moves_subtree_to_another_folder_and_to_project_root(
    async_client: AsyncClient,
) -> None:
    project = await _create_project(async_client, "Move Project")
    folder_a = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Folder A"},
        )
    ).json()
    folder_b = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Folder B"},
        )
    ).json()
    child = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Child", "parent_id": folder_a["id"]},
        )
    ).json()
    grandchild = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Grandchild", "parent_id": child["id"]},
        )
    ).json()

    # Move Child (and its subtree) from Folder A into Folder B
    move_res = await async_client.patch(
        f"/api/folders/{child['id']}",
        json={"parent_id": folder_b["id"]},
    )
    assert move_res.status_code == 200
    assert move_res.json()["parent_id"] == folder_b["id"]
    assert move_res.json()["name"] == "Child"

    # Grandchild breadcrumbs now reflect Folder B -> Child -> Grandchild
    gc_detail = (await async_client.get(f"/api/folders/{grandchild['id']}")).json()
    assert gc_detail["breadcrumbs"] == [
        {"id": folder_b["id"], "name": "Folder B"},
        {"id": child["id"], "name": "Child"},
        {"id": grandchild["id"], "name": "Grandchild"},
    ]

    # Move Child to Project root via explicit parent_id: null and rename at the same time
    move_root_res = await async_client.patch(
        f"/api/folders/{child['id']}",
        json={"name": "Root Child", "parent_id": None},
    )
    assert move_root_res.status_code == 200
    assert move_root_res.json()["parent_id"] is None
    assert move_root_res.json()["name"] == "Root Child"

    gc_detail_after = (await async_client.get(f"/api/folders/{grandchild['id']}")).json()
    assert gc_detail_after["breadcrumbs"] == [
        {"id": child["id"], "name": "Root Child"},
        {"id": grandchild["id"], "name": "Grandchild"},
    ]


@pytest.mark.integration
async def test_patch_folder_rejects_cycles_missing_parent_and_cross_project_parent(
    async_client: AsyncClient,
) -> None:
    project_a = await _create_project(async_client, "Cycle Project A")
    project_b = await _create_project(async_client, "Cycle Project B")

    root = (
        await async_client.post(
            f"/api/projects/{project_a['id']}/folders",
            json={"name": "Root"},
        )
    ).json()
    child = (
        await async_client.post(
            f"/api/projects/{project_a['id']}/folders",
            json={"name": "Child", "parent_id": root["id"]},
        )
    ).json()
    grandchild = (
        await async_client.post(
            f"/api/projects/{project_a['id']}/folders",
            json={"name": "Grandchild", "parent_id": child["id"]},
        )
    ).json()
    other_project_folder = (
        await async_client.post(
            f"/api/projects/{project_b['id']}/folders",
            json={"name": "Other Root"},
        )
    ).json()

    # Moving into itself -> 400
    self_res = await async_client.patch(
        f"/api/folders/{root['id']}",
        json={"parent_id": root["id"]},
    )
    assert self_res.status_code == 400
    assert "descendant" in self_res.json()["detail"].lower()

    # Moving into direct child -> 400
    direct_cycle_res = await async_client.patch(
        f"/api/folders/{root['id']}",
        json={"parent_id": child["id"]},
    )
    assert direct_cycle_res.status_code == 400
    assert "descendant" in direct_cycle_res.json()["detail"].lower()

    # Moving into deep descendant -> 400
    deep_cycle_res = await async_client.patch(
        f"/api/folders/{root['id']}",
        json={"parent_id": grandchild["id"]},
    )
    assert deep_cycle_res.status_code == 400
    assert "descendant" in deep_cycle_res.json()["detail"].lower()

    # Nonexistent target parent -> 404
    missing_parent_res = await async_client.patch(
        f"/api/folders/{child['id']}",
        json={"parent_id": str(uuid.uuid4())},
    )
    assert missing_parent_res.status_code == 404
    assert "not found" in missing_parent_res.json()["detail"].lower()

    # Cross-project target parent -> 400
    cross_project_res = await async_client.patch(
        f"/api/folders/{child['id']}",
        json={"parent_id": other_project_folder["id"]},
    )
    assert cross_project_res.status_code == 400
    assert "same project" in cross_project_res.json()["detail"].lower()

    # Verify original tree is untouched
    gc_detail = (await async_client.get(f"/api/folders/{grandchild['id']}")).json()
    assert [b["id"] for b in gc_detail["breadcrumbs"]] == [
        root["id"],
        child["id"],
        grandchild["id"],
    ]


@pytest.mark.integration
async def test_patch_folder_rejects_sibling_name_collisions_with_409(
    async_client: AsyncClient,
) -> None:
    project = await _create_project(async_client, "Collision Project")
    root_a = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Notes"},
        )
    ).json()
    root_b = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Archive"},
        )
    ).json()
    child_in_b = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "notes", "parent_id": root_b["id"]},
        )
    ).json()
    child_in_a = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "NOTES", "parent_id": root_a["id"]},
        )
    ).json()

    # Renaming root_b to collide with root_a (case-insensitive) -> 409
    rename_conflict = await async_client.patch(
        f"/api/folders/{root_b['id']}",
        json={"name": "  notes  "},
    )
    assert rename_conflict.status_code == 409
    assert "already exists" in rename_conflict.json()["detail"].lower()

    # Moving child_in_b ("notes") to Project root where "Notes" exists -> 409
    move_root_conflict = await async_client.patch(
        f"/api/folders/{child_in_b['id']}",
        json={"parent_id": None},
    )
    assert move_root_conflict.status_code == 409
    assert "already exists" in move_root_conflict.json()["detail"].lower()

    # Moving child_in_b ("notes") into root_a where "NOTES" exists -> 409
    move_folder_conflict = await async_client.patch(
        f"/api/folders/{child_in_b['id']}",
        json={"parent_id": root_a["id"]},
    )
    assert move_folder_conflict.status_code == 409
    assert "already exists" in move_folder_conflict.json()["detail"].lower()

    # Moving child_in_a into root_b while renaming to a non-colliding name -> 200
    move_and_rename = await async_client.patch(
        f"/api/folders/{child_in_a['id']}",
        json={"parent_id": root_b["id"], "name": "Notes Copy"},
    )
    assert move_and_rename.status_code == 200
    assert move_and_rename.json()["parent_id"] == root_b["id"]
    assert move_and_rename.json()["name"] == "Notes Copy"


@pytest.mark.integration
async def test_delete_folder_returns_404_when_missing(
    async_client: AsyncClient,
) -> None:
    response = await async_client.delete(f"/api/folders/{uuid.uuid4()}")
    assert response.status_code == 404
    assert "not found" in response.json()["detail"].lower()


@pytest.mark.integration
async def test_delete_folder_cascade_deletes_nested_subtree_and_updates_project_folder_count(
    async_client: AsyncClient,
) -> None:
    project = await _create_project(async_client, "Cascade Folder Project")

    root_a = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Root A"},
        )
    ).json()
    root_b = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Root B"},
        )
    ).json()
    child_a1 = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Child A1", "parent_id": root_a["id"]},
        )
    ).json()
    child_a2 = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Child A2", "parent_id": root_a["id"]},
        )
    ).json()
    grandchild = (
        await async_client.post(
            f"/api/projects/{project['id']}/folders",
            json={"name": "Grandchild A1a", "parent_id": child_a1["id"]},
        )
    ).json()

    initial_project = (await async_client.get(f"/api/projects/{project['id']}")).json()
    assert initial_project["folder_count"] == 5

    # Delete nested subtree rooted at Child A1 (deletes Child A1 + Grandchild A1a)
    delete_nested = await async_client.delete(f"/api/folders/{child_a1['id']}")
    assert delete_nested.status_code == 204
    assert delete_nested.content == b""

    assert (await async_client.get(f"/api/folders/{child_a1['id']}")).status_code == 404
    assert (await async_client.get(f"/api/folders/{grandchild['id']}")).status_code == 404

    root_a_detail = (await async_client.get(f"/api/folders/{root_a['id']}")).json()
    assert [c["name"] for c in root_a_detail["folders"]] == ["Child A2"]

    after_nested_project = (await async_client.get(f"/api/projects/{project['id']}")).json()
    assert after_nested_project["folder_count"] == 3

    # Delete root Folder Root A (deletes Root A + Child A2)
    delete_root = await async_client.delete(f"/api/folders/{root_a['id']}")
    assert delete_root.status_code == 204

    assert (await async_client.get(f"/api/folders/{root_a['id']}")).status_code == 404
    assert (await async_client.get(f"/api/folders/{child_a2['id']}")).status_code == 404

    remaining_folders = (await async_client.get(f"/api/projects/{project['id']}/folders")).json()
    assert [f["id"] for f in remaining_folders] == [root_b["id"]]

    final_project = (await async_client.get(f"/api/projects/{project['id']}")).json()
    assert final_project["folder_count"] == 1
