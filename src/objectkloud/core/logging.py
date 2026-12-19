"""Centralized logging configuration for ObjectKloud."""

from __future__ import annotations

import json
import logging
import sys
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Any

from objectkloud.core.config import LogFormat, LogLevel

_request_id_ctx: ContextVar[str | None] = ContextVar("objectkloud_request_id", default=None)

_STANDARD_RECORD_ATTRS = frozenset(logging.LogRecord("", 0, "", 0, "", (), None).__dict__.keys())


def set_request_id(request_id: str | None) -> None:
    """Bind a correlation/request identifier to the current execution context."""
    _request_id_ctx.set(request_id)


def get_request_id() -> str | None:
    """Return the correlation/request identifier for the current context, if any."""
    return _request_id_ctx.get()


class JsonLogFormatter(logging.Formatter):
    """Formats log records as single-line JSON objects for structured log pipelines."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, tz=UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        request_id = get_request_id()
        if request_id is not None:
            payload["request_id"] = request_id

        extras = {
            key: value
            for key, value in record.__dict__.items()
            if key not in _STANDARD_RECORD_ATTRS and not key.startswith("_")
        }
        if extras:
            payload["extra"] = extras

        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)

        return json.dumps(payload, default=str)


class ConsoleLogFormatter(logging.Formatter):
    """Formats log records as concise human-readable lines for local development."""

    def format(self, record: logging.LogRecord) -> str:
        timestamp = datetime.fromtimestamp(record.created, tz=UTC).strftime("%Y-%m-%d %H:%M:%S")
        request_id = get_request_id()
        correlation = f" [req={request_id}]" if request_id is not None else ""
        base = (
            f"{timestamp} | {record.levelname:<8} | {record.name}{correlation}"
            f" | {record.getMessage()}"
        )
        if record.exc_info:
            return f"{base}\n{self.formatException(record.exc_info)}"
        return base


def _build_formatter(log_format: LogFormat | str) -> logging.Formatter:
    resolved_format = LogFormat(str(log_format).lower())
    if resolved_format is LogFormat.JSON:
        return JsonLogFormatter()
    return ConsoleLogFormatter()


def configure_logging(
    level: LogLevel | str = LogLevel.INFO,
    log_format: LogFormat | str = LogFormat.CONSOLE,
) -> None:
    """Configure root and ASGI server loggers consistently without duplicate handlers."""
    resolved_level = LogLevel(str(level).upper())
    numeric_level = getattr(logging, resolved_level.value)

    handler = logging.StreamHandler(sys.stdout)
    handler.setLevel(numeric_level)
    handler.setFormatter(_build_formatter(log_format))

    root_logger = logging.getLogger()
    root_logger.handlers.clear()
    root_logger.setLevel(numeric_level)
    root_logger.addHandler(handler)

    # Align Uvicorn loggers with the centralized root handler rather than duplicating output.
    for logger_name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        server_logger = logging.getLogger(logger_name)
        server_logger.handlers.clear()
        server_logger.setLevel(numeric_level)
        server_logger.propagate = True


def get_logger(name: str) -> logging.Logger:
    """Return a module-scoped logger."""
    return logging.getLogger(name)
