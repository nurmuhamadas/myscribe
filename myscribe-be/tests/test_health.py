import pytest
from fastapi.testclient import TestClient
from httpx import AsyncClient

from myscribe_be.config import Settings
from myscribe_be.main import create_app
from tests.conftest import make_async_client


def test_health_returns_ok() -> None:
    client = TestClient(create_app())
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_default_cors_allows_vite_dev_origin() -> None:
    client = TestClient(create_app(Settings(_env_file=None)))
    response = client.get("/health", headers={"Origin": "http://localhost:5173"})

    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"


@pytest.mark.integration
async def test_health_ready_returns_ok(async_client: AsyncClient) -> None:
    response = await async_client.get("/health/ready")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


async def test_health_ready_returns_503_when_db_unreachable() -> None:
    app = create_app(
        Settings(database_url="postgresql+psycopg://myscribe:myscribe@127.0.0.1:1/myscribe")
    )
    async with make_async_client(app) as client:
        response = await client.get("/health/ready")

    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
