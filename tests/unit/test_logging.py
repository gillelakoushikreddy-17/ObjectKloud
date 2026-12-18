"""Unit tests for centralized logging configuration and formatting."""

from __future__ import annotations

import json
import logging

from objectcloud.core.config import LogFormat, LogLevel
from objectcloud.core.logging import (
    ConsoleLogFormatter,
    JsonLogFormatter,
    configure_logging,
    set_request_id,
)


def test_configure_logging_sets_root_and_uvicorn_levels() -> None:
    """Verify configure_logging configures single root handler and aligns server loggers."""
    configure_logging(level=LogLevel.WARNING, log_format=LogFormat.CONSOLE)

    root_logger = logging.getLogger()
    assert root_logger.level == logging.WARNING
    assert len(root_logger.handlers) == 1
    assert isinstance(root_logger.handlers[0].formatter, ConsoleLogFormatter)

    for server_logger_name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        server_logger = logging.getLogger(server_logger_name)
        assert server_logger.level == logging.WARNING
        assert server_logger.handlers == []
        assert server_logger.propagate is True


def test_json_formatter_outputs_structured_payload_with_request_id() -> None:
    """Verify JSON log formatter emits valid JSON containing metadata and request_id."""
    formatter = JsonLogFormatter()
    set_request_id("req-12345")

    record = logging.LogRecord(
        name="objectcloud.test",
        level=logging.INFO,
        pathname=__file__,
        lineno=42,
        msg="Service started on %s",
        args=("localhost",),
        exc_info=None,
    )
    rendered = formatter.format(record)
    parsed = json.loads(rendered)

    assert parsed["level"] == "INFO"
    assert parsed["logger"] == "objectcloud.test"
    assert parsed["message"] == "Service started on localhost"
    assert parsed["request_id"] == "req-12345"
    assert "timestamp" in parsed


def test_console_formatter_includes_request_id_when_bound() -> None:
    """Verify console log formatter includes correlation ID when present."""
    formatter = ConsoleLogFormatter()
    set_request_id("req-abc")

    record = logging.LogRecord(
        name="objectcloud.api",
        level=logging.ERROR,
        pathname=__file__,
        lineno=10,
        msg="Boom",
        args=(),
        exc_info=None,
    )
    rendered = formatter.format(record)

    assert "ERROR" in rendered
    assert "objectcloud.api [req=req-abc]" in rendered
    assert rendered.endswith("| Boom")
