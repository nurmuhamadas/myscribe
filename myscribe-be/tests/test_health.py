import pytest
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient

from myscribe_be.config import Settings
from myscribe_be.main import create_app


def test_health_returns_ok() -> None:
    client = TestClient(create_app())
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.integration
async def test_health_ready_returns_ok(async_client: AsyncClient) -> None:
    response = await async_client.get("/health/ready")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


async def test_health_ready_returns_503_when_db_unreachable() -> None:
    app = create_app(
        Settings(database_url="postgresql+psycopg://myscribe:myscribe@127.0.0.1:1/myscribe")
    )
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get("/health/ready")

    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
