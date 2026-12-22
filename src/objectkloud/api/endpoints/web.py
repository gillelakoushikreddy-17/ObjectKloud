"""Static Web Drive UI endpoint serving the browser-side zero-knowledge client."""

from __future__ import annotations

import html
from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import HTMLResponse

from objectkloud.api.dependencies import SettingsDep

WEB_DIR: Path = Path(__file__).resolve().parents[2] / "web"
_INDEX_TEMPLATE = (WEB_DIR / "index.html").read_text(encoding="utf-8")

router = APIRouter(include_in_schema=False)


def _render_index(api_v1_prefix: str) -> HTMLResponse:
    rendered = _INDEX_TEMPLATE.replace(
        "__OBJECTKLOUD_API_PREFIX__",
        html.escape(api_v1_prefix, quote=True),
    )
    return HTMLResponse(
        content=rendered,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
        },
    )


@router.get("/", response_class=HTMLResponse)
@router.get("/drive", response_class=HTMLResponse)
async def serve_web_drive(settings: SettingsDep) -> HTMLResponse:
    """Serve the ObjectKloud Web Drive single-page interface."""
    return _render_index(settings.api_v1_prefix)
