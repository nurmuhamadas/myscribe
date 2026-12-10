import os
from collections.abc import AsyncIterator

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.config import Settings
from myscribe_be.db import create_db_engine
from myscribe_be.main import create_app

DEFAULT_TEST_DATABASE_URL = "postgresql+psycopg://myscribe:myscribe@localhost:5432/myscribe_test"


@pytest.fixture
def test_database_url() -> str:
    return os.environ.get("TEST_DATABASE_URL", DEFAULT_TEST_DATABASE_URL)


@pytest.fixture
async def db_session(test_database_url: str) -> AsyncIterator[AsyncSession]:
    engine = create_db_engine(test_database_url)
    try:
        async with engine.connect() as connection:
            transaction = await connection.begin()
            async with AsyncSession(
                bind=connection,
                join_transaction_mode="create_savepoint",
                expire_on_commit=False,
            ) as session:
                try:
                    yield session
                finally:
                    await session.close()
                    await transaction.rollback()
    finally:
        await engine.dispose()


@pytest.fixture
async def async_client(test_database_url: str) -> AsyncIterator[AsyncClient]:
    app = create_app(Settings(database_url=test_database_url))
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            yield client
