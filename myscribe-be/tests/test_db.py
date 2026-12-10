from typing import Annotated

import pytest
from fastapi import Depends
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.config import Settings
from myscribe_be.db import create_db_engine, get_db
from myscribe_be.main import create_app


@pytest.mark.integration
async def test_db_session_rolls_back_changes_for_isolation(
    db_session: AsyncSession,
    test_database_url: str,
) -> None:
    await db_session.execute(text("CREATE TABLE _rollback_probe (id integer)"))
    await db_session.execute(text("INSERT INTO _rollback_probe (id) VALUES (42)"))

    result = await db_session.execute(text("SELECT id FROM _rollback_probe"))
    assert result.scalar_one() == 42

    # Uncommitted transaction must not be visible to other connections.
    probe_engine = create_db_engine(test_database_url)
    try:
        async with probe_engine.connect() as conn:
            table = await conn.scalar(text("SELECT to_regclass('public._rollback_probe')"))
            assert table is None
    finally:
        await probe_engine.dispose()


@pytest.mark.integration
async def test_get_db_rolls_back_on_unhandled_exception(test_database_url: str) -> None:
    app = create_app(Settings(database_url=test_database_url))

    @app.post("/_test-boom")
    async def boom(db: Annotated[AsyncSession, Depends(get_db)]) -> None:
        await db.execute(text("CREATE TABLE _exc_probe (id integer)"))
        raise RuntimeError("boom")

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app, raise_app_exceptions=False)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.post("/_test-boom")
            assert response.status_code == 500

            # Pool remains healthy after rollback.
            ready = await client.get("/health/ready")
            assert ready.status_code == 200

    probe_engine = create_db_engine(test_database_url)
    try:
        async with probe_engine.connect() as conn:
            table = await conn.scalar(text("SELECT to_regclass('public._exc_probe')"))
            assert table is None
    finally:
        await probe_engine.dispose()
