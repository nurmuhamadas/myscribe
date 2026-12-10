import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.config import Settings
from myscribe_be.db import create_db_engine, get_db
from myscribe_be.main import create_app

DEFAULT_TEST_DATABASE_URL = "postgresql+psycopg://myscribe:myscribe@localhost:5432/myscribe_test"


@asynccontextmanager
async def make_async_client(
    app: FastAPI,
    *,
    raise_app_exceptions: bool = True,
) -> AsyncIterator[AsyncClient]:
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app, raise_app_exceptions=raise_app_exceptions)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            yield client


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
async def async_client(
    test_database_url: str,
    db_session: AsyncSession,
) -> AsyncIterator[AsyncClient]:
    app = create_app(Settings(database_url=test_database_url))

    async def override_get_db() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    try:
        async with make_async_client(app) as client:
            yield client
    finally:
        app.dependency_overrides.clear()
