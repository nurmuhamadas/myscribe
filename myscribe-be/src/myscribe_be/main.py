import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.config import Settings
from myscribe_be.db import create_db_engine, create_session_factory, get_db
from myscribe_be.routers.folders import router as folders_router
from myscribe_be.routers.items import router as items_router
from myscribe_be.routers.projects import router as projects_router
from myscribe_be.transcription import FasterWhisperTranscriber, Transcriber
from myscribe_be.worker import TranscriptionWorker

logger = logging.getLogger(__name__)


def create_app(
    settings: Settings | None = None,
    *,
    transcriber: Transcriber | None = None,
) -> FastAPI:
    app_settings = settings or Settings()
    app_transcriber = transcriber or FasterWhisperTranscriber()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine = create_db_engine(app_settings.database_url)
        session_factory = create_session_factory(engine)
        worker = TranscriptionWorker(
            session_factory=session_factory,
            media_storage_dir=app_settings.media_storage_dir,
            transcriber=app_transcriber,
        )
        app.state.engine = engine
        app.state.session_factory = session_factory
        app.state.transcription_worker = worker
        await worker.start()
        try:
            yield
        finally:
            await worker.stop()
            await engine.dispose()

    app = FastAPI(title=app_settings.app_name, lifespan=lifespan)
    app.state.settings = app_settings

    app.add_middleware(
        CORSMiddleware,
        allow_origins=app_settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition"],
    )

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/health/ready", response_model=None)
    async def health_ready(
        db: Annotated[AsyncSession, Depends(get_db)],
    ) -> dict[str, str] | JSONResponse:
        try:
            await db.execute(text("SELECT 1"))
        except (SQLAlchemyError, OSError):
            logger.exception("Database readiness check failed")
            return JSONResponse(status_code=503, content={"status": "unavailable"})
        return {"status": "ok"}

    app.include_router(projects_router)
    app.include_router(folders_router)
    app.include_router(items_router)

    return app


app = create_app()
