import uuid

import pytest
from httpx import AsyncClient


@pytest.mark.integration
async def test_list_projects_returns_empty_list_when_none_exist(
    async_client: AsyncClient,
) -> None:
    response = await async_client.get("/api/projects")

    assert response.status_code == 200
    assert response.json() == []


@pytest.mark.integration
async def test_create_project_trims_whitespace_and_persists(
    async_client: AsyncClient,
) -> None:
    create_response = await async_client.post(
        "/api/projects",
        json={
            "name": "  Client Interviews  ",
            "description": "  Q2 research recordings  ",
        },
    )

    assert create_response.status_code == 201
    created = create_response.json()
    uuid.UUID(created["id"])
    assert created["name"] == "Client Interviews"
    assert created["description"] == "Q2 research recordings"
    assert created["folder_count"] == 0
    assert created["created_at"]
    assert created["updated_at"]

    no_desc_response = await async_client.post(
        "/api/projects",
        json={"name": "Podcast Season 1", "description": "   "},
    )
    assert no_desc_response.status_code == 201
    assert no_desc_response.json()["description"] is None

    list_response = await async_client.get("/api/projects")
    assert list_response.status_code == 200
    listed = list_response.json()
    assert [project["name"] for project in listed] == [
        "Client Interviews",
        "Podcast Season 1",
    ]
    assert listed[0]["id"] == created["id"]
    assert listed[0]["folder_count"] == 0


@pytest.mark.integration
async def test_list_projects_sorts_alphabetically_case_insensitively(
    async_client: AsyncClient,
) -> None:
    for name in ["zebra", "Alpha", "beta", "aardvark"]:
        response = await async_client.post("/api/projects", json={"name": name})
        assert response.status_code == 201

    list_response = await async_client.get("/api/projects")
    assert list_response.status_code == 200
    assert [project["name"] for project in list_response.json()] == [
        "aardvark",
        "Alpha",
        "beta",
        "zebra",
    ]


@pytest.mark.integration
@pytest.mark.parametrize("invalid_name", ["", "   ", "\t\n ", "a" * 256])
async def test_create_project_rejects_invalid_name_with_422(
    async_client: AsyncClient,
    invalid_name: str,
) -> None:
    response = await async_client.post("/api/projects", json={"name": invalid_name})

    assert response.status_code == 422


@pytest.mark.integration
async def test_create_project_accepts_255_char_name(
    async_client: AsyncClient,
) -> None:
    max_name = "a" * 255
    response = await async_client.post("/api/projects", json={"name": f"  {max_name}  "})

    assert response.status_code == 201
    assert response.json()["name"] == max_name


@pytest.mark.integration
async def test_create_project_rejects_case_insensitive_duplicate_with_409(
    async_client: AsyncClient,
) -> None:
    first = await async_client.post("/api/projects", json={"name": "Research Notes"})
    assert first.status_code == 201

    duplicate = await async_client.post("/api/projects", json={"name": "  research notes  "})
    assert duplicate.status_code == 409
    assert "already exists" in duplicate.json()["detail"].lower()

    list_response = await async_client.get("/api/projects")
    assert list_response.status_code == 200
    assert [project["name"] for project in list_response.json()] == ["Research Notes"]


@pytest.mark.integration
async def test_get_project_returns_project_with_folder_count(
    async_client: AsyncClient,
) -> None:
    create_response = await async_client.post(
        "/api/projects",
        json={"name": "Field Recordings", "description": "Outdoor audio"},
    )
    assert create_response.status_code == 201
    created = create_response.json()

    get_response = await async_client.get(f"/api/projects/{created['id']}")

    assert get_response.status_code == 200
    fetched = get_response.json()
    assert fetched["id"] == created["id"]
    assert fetched["name"] == "Field Recordings"
    assert fetched["description"] == "Outdoor audio"
    assert fetched["folder_count"] == 0
    assert fetched["created_at"] == created["created_at"]
    assert fetched["updated_at"] == created["updated_at"]


@pytest.mark.integration
async def test_get_project_returns_404_when_missing(
    async_client: AsyncClient,
) -> None:
    response = await async_client.get(f"/api/projects/{uuid.uuid4()}")

    assert response.status_code == 404
    assert "not found" in response.json()["detail"].lower()


@pytest.mark.integration
async def test_update_project_updates_name_and_description_with_trimming(
    async_client: AsyncClient,
) -> None:
    create_response = await async_client.post(
        "/api/projects",
        json={"name": "Original Name", "description": "Initial description"},
    )
    assert create_response.status_code == 201
    project_id = create_response.json()["id"]

    patch_response = await async_client.patch(
        f"/api/projects/{project_id}",
        json={"name": "  Renamed Project  ", "description": "  Updated notes  "},
    )

    assert patch_response.status_code == 200
    updated = patch_response.json()
    assert updated["id"] == project_id
    assert updated["name"] == "Renamed Project"
    assert updated["description"] == "Updated notes"
    assert updated["folder_count"] == 0

    get_response = await async_client.get(f"/api/projects/{project_id}")
    assert get_response.status_code == 200
    assert get_response.json()["name"] == "Renamed Project"
    assert get_response.json()["description"] == "Updated notes"


@pytest.mark.integration
async def test_update_project_preserves_omitted_fields_and_clears_description(
    async_client: AsyncClient,
) -> None:
    create_response = await async_client.post(
        "/api/projects",
        json={"name": "Interview Series", "description": "Keep me"},
    )
    assert create_response.status_code == 201
    project_id = create_response.json()["id"]

    name_only = await async_client.patch(
        f"/api/projects/{project_id}",
        json={"name": "Interview Series v2"},
    )
    assert name_only.status_code == 200
    assert name_only.json()["name"] == "Interview Series v2"
    assert name_only.json()["description"] == "Keep me"

    desc_only = await async_client.patch(
        f"/api/projects/{project_id}",
        json={"description": "  Revised summary  "},
    )
    assert desc_only.status_code == 200
    assert desc_only.json()["name"] == "Interview Series v2"
    assert desc_only.json()["description"] == "Revised summary"

    clear_null = await async_client.patch(
        f"/api/projects/{project_id}",
        json={"description": None},
    )
    assert clear_null.status_code == 200
    assert clear_null.json()["description"] is None

    set_again = await async_client.patch(
        f"/api/projects/{project_id}",
        json={"description": "Temporary"},
    )
    assert set_again.status_code == 200
    assert set_again.json()["description"] == "Temporary"

    clear_whitespace = await async_client.patch(
        f"/api/projects/{project_id}",
        json={"description": "   "},
    )
    assert clear_whitespace.status_code == 200
    assert clear_whitespace.json()["description"] is None


@pytest.mark.integration
async def test_update_project_allows_same_name_and_casing_change(
    async_client: AsyncClient,
) -> None:
    create_response = await async_client.post(
        "/api/projects",
        json={"name": "research notes", "description": "Draft"},
    )
    assert create_response.status_code == 201
    project_id = create_response.json()["id"]

    same_name = await async_client.patch(
        f"/api/projects/{project_id}",
        json={"name": "research notes", "description": "Final"},
    )
    assert same_name.status_code == 200
    assert same_name.json()["name"] == "research notes"
    assert same_name.json()["description"] == "Final"

    recased = await async_client.patch(
        f"/api/projects/{project_id}",
        json={"name": "Research Notes"},
    )
    assert recased.status_code == 200
    assert recased.json()["name"] == "Research Notes"


@pytest.mark.integration
@pytest.mark.parametrize("invalid_name", [None, "", "   ", "\t\n ", "a" * 256])
async def test_update_project_rejects_invalid_name_with_422(
    async_client: AsyncClient,
    invalid_name: str | None,
) -> None:
    create_response = await async_client.post(
        "/api/projects",
        json={"name": "Valid Project"},
    )
    assert create_response.status_code == 201
    project_id = create_response.json()["id"]

    response = await async_client.patch(
        f"/api/projects/{project_id}",
        json={"name": invalid_name},
    )

    assert response.status_code == 422


@pytest.mark.integration
async def test_update_project_accepts_255_char_name(
    async_client: AsyncClient,
) -> None:
    create_response = await async_client.post(
        "/api/projects",
        json={"name": "Short Name"},
    )
    assert create_response.status_code == 201
    project_id = create_response.json()["id"]

    max_name = "b" * 255
    response = await async_client.patch(
        f"/api/projects/{project_id}",
        json={"name": f"  {max_name}  "},
    )

    assert response.status_code == 200
    assert response.json()["name"] == max_name


@pytest.mark.integration
async def test_update_project_rejects_case_insensitive_duplicate_with_409(
    async_client: AsyncClient,
) -> None:
    first = await async_client.post("/api/projects", json={"name": "Alpha Team"})
    second = await async_client.post("/api/projects", json={"name": "Beta Team"})
    assert first.status_code == 201
    assert second.status_code == 201
    second_id = second.json()["id"]

    conflict = await async_client.patch(
        f"/api/projects/{second_id}",
        json={"name": "  alpha team  "},
    )
    assert conflict.status_code == 409
    assert "already exists" in conflict.json()["detail"].lower()

    get_second = await async_client.get(f"/api/projects/{second_id}")
    assert get_second.status_code == 200
    assert get_second.json()["name"] == "Beta Team"


@pytest.mark.integration
async def test_update_project_returns_404_when_missing(
    async_client: AsyncClient,
) -> None:
    response = await async_client.patch(
        f"/api/projects/{uuid.uuid4()}",
        json={"name": "Ghost Project"},
    )

    assert response.status_code == 404
    assert "not found" in response.json()["detail"].lower()


@pytest.mark.integration
async def test_delete_project_removes_project_and_returns_204(
    async_client: AsyncClient,
) -> None:
    create_response = await async_client.post(
        "/api/projects",
        json={"name": "Disposable Project", "description": "To be deleted"},
    )
    assert create_response.status_code == 201
    project_id = create_response.json()["id"]

    delete_response = await async_client.delete(f"/api/projects/{project_id}")

    assert delete_response.status_code == 204
    assert delete_response.content == b""

    get_response = await async_client.get(f"/api/projects/{project_id}")
    assert get_response.status_code == 404

    list_response = await async_client.get("/api/projects")
    assert list_response.status_code == 200
    assert list_response.json() == []


@pytest.mark.integration
async def test_delete_project_returns_404_when_missing(
    async_client: AsyncClient,
) -> None:
    response = await async_client.delete(f"/api/projects/{uuid.uuid4()}")

    assert response.status_code == 404
    assert "not found" in response.json()["detail"].lower()
