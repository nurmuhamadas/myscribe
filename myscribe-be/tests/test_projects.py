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
