import pytest

from myscribe_be.main import create_app

# Routes named by spec #11. The documented OpenAPI contract must match the spec's HTTP verbs.
SPEC_ROUTES = [
    ("post", "/api/projects/{project_id}/items"),
    ("get", "/api/projects/{project_id}/items"),
    ("get", "/api/items/{item_id}"),
    ("patch", "/api/items/{item_id}"),
    ("put", "/api/items/{item_id}/transcript"),
    ("post", "/api/items/{item_id}/retry"),
    ("delete", "/api/items/{item_id}"),
    ("get", "/api/items/{item_id}/audio"),
    ("get", "/api/items/{item_id}/export"),
]


@pytest.mark.parametrize(("method", "path"), SPEC_ROUTES)
def test_openapi_documents_spec_route(method: str, path: str) -> None:
    paths = create_app().openapi()["paths"]

    assert method in paths.get(path, {})
