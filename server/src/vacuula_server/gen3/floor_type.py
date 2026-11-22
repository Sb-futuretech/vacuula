"""Floor type on a gen3 robot's map, from the brush load in its black box (gen3/live_position.py).

Field 17 of the black box's motor packet (type 44) rises with the floor's resistance at the same brush
speed (field 18). Measured on a D7 (2026-11-08): hard floor about 16,700, a low runner about 42,000,
a high pile carpet about 74,000. Every run adds its samples to its map, so the picture grows with the
runs that pass a place; a cell shows what most of its last KEEP_VOTES runs said, so a mistake (a
threshold that was wrong, a carpet taken away) fades once enough runs passed it again.

Connected carpet areas of at least MIN_PATCH_M2 come with a rectangle around them, as a zone to offer.
"""
from __future__ import annotations

import json
import logging
import statistics
import threading

from vacuula_server.constants import DATA_DIR

logger = logging.getLogger(__name__)

PKT_MOTORS = 44
LOAD_FIELD, BRUSH_RPM_FIELD = 17, 18   # int32 fields of the motor packet
HARD, LOW, HIGH = 1, 2, 3
# Brush load thresholds relative to the robot's own load on hard floor: two D7 differ by a factor of two
# (2026-11-15, the same hard floors: sb1 median 23,000, huugo 44,000 -- with fixed thresholds huugo
# showed nearly a whole flat as runner). Factors from sb1's former fixed thresholds (25,000 / 55,000 at
# its hard floor of about 20,300).
LOW_FACTOR, HIGH_FACTOR = 1.25, 2.7
BASE_SHARE = 0.2      # a robot's hard floor load: what 20 % of a run's samples stay below (most floor is hard)
BASE_RUNS = 7         # ... as the median over its last this many runs (a run on carpet only doesn't move it)
ROBOTS_KEY = "_robots"  # in FLOOR_FILE: per robot its runs' hard floor loads
# where the brush acts: about 10 cm ahead of the robot's centre (from edge crossings on a D7: the load
# changes ~20 cm later leaving a carpet than entering it at the same edge, motor lag included)
BRUSH_AHEAD_CELLS = 2.5
BRUSH_SIDE_CELLS = 1.5    # each sample counts across the brush this far to either side (about 6 cm of its 13.5)
CLOSE_CELLS = 5            # gaps between lanes up to this wide are filled (not where hard floor was measured)
SMOOTH = 11               # samples (10 a second): each counts with the median load around it, so a short
                           # dip or spike (a lifted brush, a cable) doesn't decide a cell
CELL_M2 = 0.04 * 0.04
MIN_PATCH_M2 = 0.5
KEEP_VOTES = 7            # per cell the last this many runs count; stored oldest first as digits ("1121")
FLOOR_FILE = DATA_DIR / "live_floor.json"

_lock = threading.Lock()


def sample(packet: bytes) -> int | None:
    """The brush load of one motor packet, None while the brush stands."""
    if len(packet) < 4 * (BRUSH_RPM_FIELD + 1):
        return None
    load = int.from_bytes(packet[4 * LOAD_FIELD:4 * LOAD_FIELD + 4], "little", signed=True)
    rpm = int.from_bytes(packet[4 * BRUSH_RPM_FIELD:4 * BRUSH_RPM_FIELD + 4], "little", signed=True)
    return load if rpm > 0 else None


def kind(load: float, base: float) -> int:
    """Hard, runner or high pile, by the load against the robot's hard floor load `base`."""
    return HIGH if load >= base * HIGH_FACTOR else LOW if load >= base * LOW_FACTOR else HARD


def _base(data: dict, serial: str, loads: list[int]) -> float:
    """The robot's hard floor load with this run's added (kept in `data`)."""
    this = sorted(loads)[int(len(loads) * BASE_SHARE)]
    runs = data.setdefault(ROBOTS_KEY, {}).setdefault(serial, {}).setdefault("base", [])
    runs.append(this)
    del runs[:-BASE_RUNS]
    return statistics.median(runs)


def _load_file() -> dict:
    try:
        return json.loads(FLOOR_FILE.read_text())
    except (OSError, ValueError):
        return {}


def _votes(stored: str | list[int]) -> str:
    """A cell's votes as digits, oldest first. Stored before 2026-11-22 as counts [hard, runner, high]
    without an order: those become at most KEEP_VOTES digits in their proportions, the most common last."""
    if isinstance(stored, str):
        return stored
    total = sum(stored)
    if total > KEEP_VOTES:
        stored = [round(n * KEEP_VOTES / total) for n in stored]
    order = sorted(range(3), key=lambda i: (stored[i], -i))  # a tie: the lower kind newest, as it counted before
    return "".join(str(i + 1) * stored[i] for i in order)


def _majority(votes: str) -> int:
    """The kind most of a cell's votes say; a tie goes to the newest of the tied kinds."""
    best = max(votes.count(k) for k in "123")
    return int(next(k for k in reversed(votes) if votes.count(k) == best))


def add_run(serial: str, map_id: str, samples: list[tuple[float, float, int, float, float]]) -> None:
    """A run's samples in the order they were taken (map cells u, v where the brush was, brush load,
    and the unit vector across the brush in cells) onto its map: per cell its last KEEP_VOTES votes."""
    if not samples:
        return
    loads = [s[2] for s in samples]
    half = SMOOTH // 2
    with _lock:
        base = _base(_load_file(), serial, loads)  # just to know it; kept below with the counts
    per_run: dict[tuple[int, int], list[int]] = {}
    for i, (u, v, _, side_u, side_v) in enumerate(samples):
        k = kind(statistics.median(loads[max(0, i - half):i + half + 1]), base) - 1
        # a short line across the brush (side_u, side_v: unit vector to its side, in cells)
        steps = int(BRUSH_SIDE_CELLS * 2)
        cells = {(round(u + side_u * BRUSH_SIDE_CELLS * i / steps), round(v + side_v * BRUSH_SIDE_CELLS * i / steps))
                 for i in range(-steps, steps + 1)}
        for c in cells:
            per_run.setdefault(c, [0, 0, 0])[k] += 1
    with _lock:
        data = _load_file()          # fresh: another robot's run may have been added meanwhile
        _base(data, serial, loads)   # this run's hard floor load into the robot's list
        cells = data.setdefault(serial, {}).setdefault(map_id, {})
        for (u, v), counts in per_run.items():
            # each run counts once per cell: what most of its samples there said
            key = f"{u},{v}"
            cells[key] = (_votes(cells.get(key, "")) + str(max(range(3), key=lambda i: counts[i]) + 1))[-KEEP_VOTES:]
        FLOOR_FILE.write_text(json.dumps(data))
    logger.info("Floor type of %s: %d samples of this run added to map %s (hard floor load %.0f: runner from %.0f, "
                "high pile from %.0f)", serial, len(samples), map_id, base, base * LOW_FACTOR, base * HIGH_FACTOR)


EDGE_SHARE = 0.3   # a row or column belongs to the rectangle with at least this share of the patch's typical one


def _extent(coords: list[int]) -> tuple[int, int]:
    """From the first to past the last row (or column) that holds at least EDGE_SHARE of the cells a
    typical one of the patch holds: single spots sticking out of an edge don't widen the rectangle."""
    counts: dict[int, int] = {}
    for c in coords:
        counts[c] = counts.get(c, 0) + 1
    typical = sorted(counts.values())[len(counts) // 2]
    kept = [c for c, n in counts.items() if n >= EDGE_SHARE * typical]
    return min(kept), max(kept) + 1


def _patches(cells: dict[tuple[int, int], int]) -> list[dict]:
    """Connected areas of carpet (high pile, and runner or more) with a rectangle around each."""
    out = []
    for name, wanted in (("high", {HIGH}), ("runner", {LOW})):
        left = {c for c, k in cells.items() if k in wanted}
        while left:
            start = left.pop()
            comp, todo = {start}, [start]
            while todo:
                u, v = todo.pop()
                for n in ((u + 1, v), (u - 1, v), (u, v + 1), (u, v - 1)):
                    if n in left:
                        left.remove(n)
                        comp.add(n)
                        todo.append(n)
            if len(comp) * CELL_M2 < MIN_PATCH_M2:
                continue
            u0, u1 = _extent([c[0] for c in comp])
            v0, v1 = _extent([c[1] for c in comp])
            box = (u1 - u0) * (v1 - v0)
            out.append({
                "kind": name,
                "areaM2": round(len(comp) * CELL_M2, 2),
                "share": round(len(comp) / box, 2),   # how much of the rectangle is this floor
                "rect": [[u0, v0], [u1, v0], [u1, v1], [u0, v1]],
            })
    return sorted(out, key=lambda p: -p["areaM2"])


def _close(cells: dict[tuple[int, int], int]) -> dict[tuple[int, int], int]:
    """Fill the unmeasured gaps between the lanes inside carpet areas: an unmeasured cell takes the
    carpet kind if that kind lies within CLOSE_CELLS on both sides of it, across or along. Measured
    cells, hard floor included, stay as they are, so a carpet doesn't grow past its edges."""
    out = dict(cells)
    us = [c[0] for c in cells] or [0]
    vs = [c[1] for c in cells] or [0]
    for u in range(min(us), max(us) + 1):
        for v in range(min(vs), max(vs) + 1):
            if (u, v) in cells:
                continue
            for k in (HIGH, LOW):
                def seen(du: int, dv: int) -> bool:
                    return any(cells.get((u + du * i, v + dv * i)) == k for i in range(1, CLOSE_CELLS + 1))
                if (seen(1, 0) and seen(-1, 0)) or (seen(0, 1) and seen(0, -1)):
                    out[(u, v)] = k
                    break
    return out


def floor(serial: str, map_id: str) -> dict:
    """Per cell of the map its floor type ([u, v, kind], kind 1 hard, 2 runner, 3 high pile), and the
    carpet areas to offer as zones."""
    with _lock:
        stored = _load_file().get(serial, {}).get(map_id, {})
    measured = {}
    for key, votes in stored.items():
        u, v = (int(x) for x in key.split(","))
        votes = _votes(votes)
        if votes:
            measured[(u, v)] = _majority(votes)
    cells = _close(measured)
    return {
        "cells": [[u, v, k] for (u, v), k in cells.items()],
        "patches": _patches(cells),
    }
