"""Structured logs: readable colored lines in a terminal (or LOG_PRETTY=1), JSON lines otherwise.

Log sizes, ids and durations as fields; never transcript, report or prompt text.
"""

import json
import logging
import os
import sys
import time
from typing import Any

_LEVELS = {
    "debug": logging.DEBUG,
    "info": logging.INFO,
    "warn": logging.WARNING,
    "warning": logging.WARNING,
    "error": logging.ERROR,
    "silent": logging.CRITICAL + 1,
}
_COLORS = {"DEBUG": "\033[34m", "INFO": "\033[32m", "WARNING": "\033[33m", "ERROR": "\033[31m"}


class _Formatter(logging.Formatter):
    def __init__(self, pretty: bool) -> None:
        super().__init__()
        self.pretty = pretty

    def format(self, record: logging.LogRecord) -> str:
        fields: dict[str, Any] = getattr(record, "fields", {})
        if self.pretty:
            color = _COLORS.get(record.levelname, "")
            extra = " ".join(f"{k}={v}" for k, v in fields.items())
            stamp = time.strftime("%H:%M:%S", time.localtime(record.created))
            return f"[{stamp}] {color}{record.levelname}\033[0m: {record.getMessage()} {extra}".rstrip()
        return json.dumps(
            {
                "level": record.levelname.lower(),
                "time": int(record.created * 1000),
                "msg": record.getMessage(),
                **fields,
            },
            ensure_ascii=False,
            default=str,
        )


class Log:
    def __init__(self, logger: logging.Logger) -> None:
        self._logger = logger

    def set_level(self, name: str) -> None:
        self._logger.setLevel(_LEVELS.get(name, logging.INFO))

    def _log(self, level: int, msg: str, fields: dict[str, Any]) -> None:
        self._logger.log(level, msg, extra={"fields": fields})

    def debug(self, msg: str, **fields: Any) -> None:
        self._log(logging.DEBUG, msg, fields)

    def info(self, msg: str, **fields: Any) -> None:
        self._log(logging.INFO, msg, fields)

    def warning(self, msg: str, **fields: Any) -> None:
        self._log(logging.WARNING, msg, fields)

    def error(self, msg: str, **fields: Any) -> None:
        self._log(logging.ERROR, msg, fields)


def _make() -> Log:
    logger = logging.getLogger("videorecap")
    logger.propagate = False
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(_Formatter(sys.stdout.isatty() or os.environ.get("LOG_PRETTY") == "1"))
    logger.addHandler(handler)
    out = Log(logger)
    out.set_level(os.environ.get("LOG_LEVEL", "info"))
    return out


log = _make()
