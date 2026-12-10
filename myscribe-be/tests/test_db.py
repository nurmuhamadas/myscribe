from typing import Annotated

import pytest
from fastapi import Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.config import Settings
from myscribe_be.db import create_db_engine, get_db
from myscribe_be.main import create_app
from tests.conftest import make_async_client


async def _table_exists(database_url: str, table_name: str) -> bool:
    engine = create_db_engine(database_url)
    try:
        async with engine.connect() as conn:
            result = await conn.scalar(
                text("SELECT to_regclass(:name)"),
                {"name": f"public.{table_name}"},
            )
            return result is not None
    finally:
        await engine.dispose()


@pytest.mark.integration
async def test_db_session_isolates_committed_writes_in_savepoint(
    db_session: AsyncSession,
    test_database_url: str,
) -> None:
    await db_session.execute(text("CREATE TABLE _rollback_probe (id integer)"))
    await db_session.execute(text("INSERT INTO _rollback_probe (id) VALUES (42)"))
    await db_session.commit()

    result = await db_session.execute(text("SELECT id FROM _rollback_probe"))
    assert result.scalar_one() == 42

    # Even after session.commit(), the outer test transaction keeps writes isolated.
    assert not await _table_exists(test_database_url, "_rollback_probe")


@pytest.mark.integration
async def test_get_db_rolls_back_on_unhandled_exception(test_database_url: str) -> None:
    app = create_app(Settings(database_url=test_database_url))

    @app.post("/_test-boom")
    async def boom(db: Annotated[AsyncSession, Depends(get_db)]) -> None:
        await db.execute(text("CREATE TABLE _exc_probe (id integer)"))
        raise RuntimeError("boom")

    async with make_async_client(app, raise_app_exceptions=False) as client:
        response = await client.post("/_test-boom")
        assert response.status_code == 500

        # Pool remains healthy after rollback.
        ready = await client.get("/health/ready")
        assert ready.status_code == 200

    assert not await _table_exists(test_database_url, "_exc_probe")
