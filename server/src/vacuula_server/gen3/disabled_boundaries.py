"""Switched-off gen3 no-go lines stay on the server; the robot never gets them.

A D7 stores the `enabled` flag of a no-go line but ignores it while cleaning: a line saved with
`enabled: false` still blocks it (vacuula/vacuula#95, measured in upstream PR #133 on a D7 with
4.5.3-189: 0 cells cleaned past a switched-off line, 584 once the line was left out). So for
`setMapBoundaries` the switched-off lines are taken out of the command and kept here, and every
boundary list going back to the app (the robot's answer to a get or a save, and the server's cached
copy) gets them added again. To the app it looks as if the robot kept them, switched off.

They no longer count towards the ~2044-byte answer limit either (gen3/boundary_alias.py).

Kept in MAPS_DIR/<serial>/disabled_boundaries.json as {map_id: [lines]} (map ids contain ':').
Based on upstream PR #133 (DatDraggy); adapted to this fork's short ids and boundary cache.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
from pathlib import Path
from typing import Any

from vacuula_server.constants import MAPS_DIR

logger = logging.getLogger(__name__)

FILE_NAME = "disabled_boundaries.json"
_SAFE_SERIAL = re.compile(r"^[A-Za-z0-9._-]+$")

GET_CMD = "getMapBoundaries"
SET_CMD = "setMapBoundaries"

_lock = threading.Lock()


def is_disabled_line(boundary: Any) -> bool:
    return isinstance(boundary, dict) and boundary.get("type") == "polyline" and boundary.get("enabled") is False


def _file(serial: str, base: Path) -> Path | None:
    if not _SAFE_SERIAL.match(serial) or ".." in serial:
        return None
    return base / serial / FILE_NAME


def _read_all(path: Path) -> dict[str, list]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        logger.exception("Could not read %s", path)
        return {}


def load(serial: str, map_id: str, base: Path = MAPS_DIR) -> list[dict]:
    path = _file(serial, base)
    if path is None:
        return []
    with _lock:
        lines = _read_all(path).get(map_id, [])
    return [b for b in lines if is_disabled_line(b)] if isinstance(lines, list) else []


def save(serial: str, map_id: str, lines: list[dict], base: Path = MAPS_DIR) -> None:
    path = _file(serial, base)
    if path is None:
        raise ValueError(f"Refusing to store disabled boundaries for {serial!r}")
    with _lock:
        everything = _read_all(path)
        if lines:
            everything[map_id] = lines
        else:
            everything.pop(map_id, None)
        if not everything:
            path.unlink(missing_ok=True)
            return
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(everything, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)


def _set_params(data: dict) -> tuple[str, list] | None:
    params = data.get("params")
    if data.get("cmd") != SET_CMD or not isinstance(params, dict):
        return None
    map_id, boundaries = params.get("mapId"), params.get("boundaries")
    if not isinstance(map_id, str) or not isinstance(boundaries, list):
        return None
    return map_id, boundaries


def strip(data: dict) -> dict:
    """The command as the robot should get it: a boundary save without its switched-off lines.
    Changes and stores nothing; any other command comes back as it is."""
    p = _set_params(data)
    if p is None:
        return data
    kept = [b for b in p[1] if not is_disabled_line(b)]
    return data if len(kept) == len(p[1]) else {**data, "params": {**data["params"], "boundaries": kept}}


def store(serial: str, data: dict, base: Path = MAPS_DIR) -> list[dict] | None:
    """Keep the switched-off lines of a boundary save; returns what was kept before (for `rollback`),
    or None if `data` isn't a boundary save.

    Called *before* the command goes out: once the robot has the list without them, the server's copy
    is the only one left, so a late or lost answer must not lose them. Raises if they can't be stored,
    so the caller can refuse the save instead of dropping the lines."""
    p = _set_params(data)
    if p is None:
        return None
    map_id, boundaries = p
    previous = load(serial, map_id, base)
    save(serial, map_id, [b for b in boundaries if is_disabled_line(b)], base)
    return previous


def rollback(serial: str, data: dict, previous: list[dict] | None, base: Path = MAPS_DIR) -> None:
    """Put back the lines kept before a boundary save the robot never applied (it refused, or the
    command couldn't be sent)."""
    p = _set_params(data)
    if p is not None and previous is not None:
        save(serial, p[0], previous, base)


def add_back(serial: str, data: dict, content: Any, base: Path = MAPS_DIR) -> Any:
    """A boundary list for the app (the robot's answer to `data`, or the cached copy) with the kept
    switched-off lines added, unless the list already holds them. Anything else comes back unchanged."""
    params = data.get("params") if isinstance(data.get("params"), dict) else {}
    map_id = params.get("mapId")
    if data.get("cmd") not in (GET_CMD, SET_CMD) or not isinstance(map_id, str):
        return content
    stored = load(serial, map_id, base)
    if not stored:
        return content
    try:
        reply = json.loads(content.decode("utf-8") if isinstance(content, (bytes, bytearray)) else content)
        boundaries = reply["data"]["boundaries"]
        if not isinstance(boundaries, list):
            return content
    except (ValueError, KeyError, TypeError, AttributeError):
        return content
    present = {b.get("id") for b in boundaries if isinstance(b, dict)}
    missing = [b for b in stored if b.get("id") not in present]
    if not missing:
        return content
    boundaries.extend(missing)
    return json.dumps(reply, ensure_ascii=False).encode("utf-8")
