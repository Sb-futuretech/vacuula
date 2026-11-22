"""Clean several Gen3 zones one after another.

The D7 answers `ok` to a startCleaning with `boundaryIds`, but ignores the list and
cleans the whole map. Only a single `boundaryId` per run works, so the server keeps
the remaining zones here and starts the next one once the robot reports it is back
idle on its dock.

A zone the robot cannot do (e.g. `nav_floorplan_zone_unreachable`) is not an error:
the robot sets `alert`, drives home and goes idle. That zone is recorded as failed and
the queue moves on.

A robot error (picked up, brush blocked, stuck) or a stop away from the dock does not end the queue:
it is held. Once someone helps the robot and it goes on with the zone (resume on the robot or in the
app), the queue goes on with it; or the app's Continue starts the zone again (resume()). Stopping the
robot or sending it home while held keeps the queue; another cleaning, Skip, or HOLD_MAX_S end it.

Every change of the queue is pushed to the app as a `zoneQueue` event (see _broadcast).
"""
from __future__ import annotations
import json
import logging
import threading
import time
from dataclasses import dataclass, field

from vacuula_server.gen3.commands import gen3_wfile, send_and_wait
from vacuula_server.gen3.protocol import (ACTION_HOUSE_CLEANING, ACTION_MAP_CLEANING, CATEGORY_MAP, STATE_BUSY,
                                          STATE_ERROR, STATE_IDLE)
from vacuula_server.state import CONNECTION_LOST, push_to_app

logger = logging.getLogger(__name__)

# Commands from the app that mean the user took over; they end the queue
CANCELLING_COMMANDS = {"startCleaning", "stopCleaning", "sendToBase"}
# ... except while it is held: stopping the robot or sending it home is how one clears up after an error
KEEP_HELD_COMMANDS = {"stopCleaning", "sendToBase"}
# a held queue nobody went on with is dropped after this long (a robot may stand with an error all day)
HOLD_MAX_S = 24 * 3600
HELD_STOPPED = "stopped"  # held because the robot stopped away from its dock without an error
HELD_NOT_STARTED = "not_started"  # held because the robot did not take the next zone's start

# Give the robot time to settle on the dock (and upload its run map) before the next zone
NEXT_ZONE_DELAY_S = 15
COMMAND_TIMEOUT_S = 30


@dataclass
class Zone:
    map_id: str
    boundary_id: str
    name: str = ""


@dataclass
class ZoneQueue:
    zones: list[Zone]
    mode: int
    navigation_mode: int
    index: int = 0          # zone currently being cleaned
    seen_busy: bool = False  # robot reported busy since the current zone was started
    starting: bool = False   # a start for the next zone is pending
    alert: str | None = None        # alert raised while the current zone was running
    stale_alert: str | None = None  # alert already set when the current zone started
    results: list[dict] = field(default_factory=list)  # finished zones: name + alert
    skipped: bool = False    # the remaining zones were dropped; the current one still runs
    held: str | None = None  # waiting after an error (its code) or a stop away from the dock (HELD_STOPPED)
    held_at: float = 0.0

    def status(self, done: bool = False) -> dict:
        return {
            "index": self.index,
            "total": len(self.zones),
            "zones": [{"mapId": z.map_id, "boundaryId": z.boundary_id, "name": z.name} for z in self.zones],
            "results": self.results,
            "waiting": self.starting,  # between two zones, next one starts shortly
            "skipped": self.skipped,   # the zones after the current one were dropped
            "held": self.held,         # waiting at the current zone: why (error code or "stopped"), else None
            "done": done,              # last status of a finished queue
        }


# serial --> queue
_queues: dict[str, ZoneQueue] = {}
_lock = threading.Lock()


def get_status(serial: str) -> dict | None:
    with _lock:
        q = _queues.get(serial)
        return q.status() if q else None


def _broadcast(serial: str, status: dict | None) -> None:
    """Push the queue status to the app's event stream; None = the queue was cancelled."""
    push_to_app(serial, "zoneQueue", status)


def cancel(serial: str, reason: str) -> None:
    with _lock:
        q = _queues.pop(serial, None)
    if q:
        _broadcast(serial, None)
        logger.info("Zone queue for %s cancelled at zone %d/%d: %s", serial, q.index + 1, len(q.zones), reason)


def skip(serial: str) -> None:
    """Drop the zones not started yet. A running zone is finished first, so the app can still show it."""
    with _lock:
        q = _queues.get(serial)
        if q is None:
            return
        q.skipped = True
        ended = q.starting or q.held is not None  # between two zones or held: nothing runs any more
        if ended:
            _queues.pop(serial, None)
        status = q.status(done=ended)
    _broadcast(serial, status)
    logger.info("Zone queue for %s: zones after %d/%d skipped from the app", serial, q.index + 1, len(q.zones))


def start(serial: str, zones: list[Zone], mode: int, navigation_mode: int) -> tuple[bool, str]:
    """Start the first zone; the rest follow from on_state(). Blocks until the robot answers."""
    q = ZoneQueue(zones=zones, mode=mode, navigation_mode=navigation_mode)
    with _lock:
        _queues[serial] = q
    ok, msg = _start_zone(serial, q)
    if ok:
        _broadcast(serial, get_status(serial))
    else:
        cancel(serial, msg)
    return ok, msg


def on_command(serial: str, cmd: str | None) -> None:
    """A command the app sends the robot: a manual start, stop or dock takes over from the queue, but
    a stop or dock while the queue is held (clearing up after an error) keeps it."""
    if cmd not in CANCELLING_COMMANDS:
        return
    with _lock:
        q = _queues.get(serial)
        if q is not None and q.held is not None and cmd in KEEP_HELD_COMMANDS:
            logger.info("Zone queue for %s: app sent %s while held, the queue stays", serial, cmd)
            return
    cancel(serial, f"app sent {cmd}")


def on_state(serial: str, data: dict) -> None:
    """Feed every robot state (pushed events and command replies) in here."""
    robot_state = data.get("state")
    if robot_state is None:
        return

    with _lock:
        q = _queues.get(serial)
        if q is None or q.starting:
            return
        reason = _while_held(serial, q, robot_state, data) if q.held else _while_running(serial, q, robot_state, data)
    if reason:
        cancel(serial, reason)


def _while_running(serial: str, q: ZoneQueue, robot_state: int, data: dict) -> str | None:
    """A state while a zone runs; why the queue ends, else None."""
    alert = data.get("alert")
    if alert and alert != q.stale_alert and (q.seen_busy or robot_state == STATE_BUSY):
        q.alert = alert

    if robot_state == STATE_ERROR or data.get("error"):
        _hold(serial, q, data.get("error") or "error")
        return None
    if robot_state == STATE_BUSY:
        q.seen_busy = True
        return None
    if robot_state != STATE_IDLE or not q.seen_busy:
        return None  # paused, or the start has not taken effect yet
    if not (data.get("details") or {}).get("isDocked"):
        if q.index + 1 < len(q.zones):
            _hold(serial, q, HELD_STOPPED)
            return None
        # the last zone is done, the robot just did not get back onto its base (notifications says so)
        _finish_zone(serial, q)
        _queues.pop(serial, None)
        _broadcast(serial, q.status(done=True))
        logger.info("Zone queue for %s finished %d of %d zones; the robot stopped away from its base",
                    serial, len(q.results), len(q.zones))
        return None

    _finish_zone(serial, q)
    if q.skipped or q.index + 1 >= len(q.zones):
        _queues.pop(serial, None)
        _broadcast(serial, q.status(done=True))
        failed = sum(1 for r in q.results if r["alert"])
        logger.info("Zone queue for %s finished %d of %d zones (%d with alerts)", serial, len(q.results), len(q.zones), failed)
        return None
    q.index += 1
    q.seen_busy = False
    q.alert = None
    q.starting = True
    _broadcast(serial, q.status())
    logger.info("Zone queue for %s: zone done, next zone %d/%d in %ds", serial, q.index + 1, len(q.zones), NEXT_ZONE_DELAY_S)
    # not on this thread: it is the robot's reader, which has to deliver the reply
    threading.Thread(target=_start_next, args=(serial, q), daemon=True).start()
    return None


def _hold(serial: str, q: ZoneQueue, why: str) -> None:
    q.held, q.held_at = why, time.time()
    q.seen_busy = False
    _broadcast(serial, q.status())
    logger.info("Zone queue for %s held at zone %d/%d (%s): goes on when the robot does, or with Continue in the app",
                serial, q.index + 1, len(q.zones), why)


def _while_held(serial: str, q: ZoneQueue, robot_state: int, data: dict) -> str | None:
    """A state while the queue waits after an error or a stop; why it ends, else None."""
    if time.time() - q.held_at > HOLD_MAX_S:
        return f"held for more than {HOLD_MAX_S // 3600} h"
    if robot_state != STATE_BUSY:
        return None  # error, paused, idle: still waiting
    action = data.get("action")
    boundary = ((data.get("cleaning") or {}).get("boundary") or {}).get("id")
    if action == ACTION_MAP_CLEANING and boundary == q.zones[q.index].boundary_id:
        q.held = None
        q.seen_busy = True
        _broadcast(serial, q.status())
        logger.info("Zone queue for %s: the robot goes on with zone %d/%d", serial, q.index + 1, len(q.zones))
        return None
    if action in (ACTION_HOUSE_CLEANING, ACTION_MAP_CLEANING):
        return "the robot started another cleaning"
    return None  # on its way home, or other moves: still waiting


def resume(serial: str) -> tuple[bool, str]:
    """Continue a held queue: its current zone again from the start (a D7 cannot go on with a run that
    ended). The queue stays held when the robot refuses (an error not cleared yet)."""
    with _lock:
        q = _queues.get(serial)
        if q is None or q.held is None or q.starting:
            return False, "no zone queue is waiting"
        q.starting = True  # on_state leaves it alone until the start is through
    ok, msg = _start_zone(serial, q)
    with _lock:
        q.starting = False
        if ok:
            q.held = None
            q.seen_busy = False
            q.alert = None
    if ok:
        _broadcast(serial, get_status(serial))
        logger.info("Zone queue for %s: zone %d/%d started again from the app", serial, q.index + 1, len(q.zones))
    return ok, msg


def _finish_zone(serial: str, q: ZoneQueue) -> None:
    zone = q.zones[q.index]
    q.results.append({"boundaryId": zone.boundary_id, "name": zone.name, "alert": q.alert})
    if q.alert:
        logger.warning("Zone queue for %s: zone %d/%d %r ended with alert %s", serial, q.index + 1, len(q.zones), zone.name or zone.boundary_id, q.alert)


def _start_next(serial: str, q: ZoneQueue) -> None:
    time.sleep(NEXT_ZONE_DELAY_S)
    with _lock:
        if _queues.get(serial) is not q:
            return  # cancelled while waiting
    ok, msg = _start_zone(serial, q)
    with _lock:
        q.starting = False
        if not ok and _queues.get(serial) is q:
            logger.info("Zone queue for %s: zone %d/%d not started: %s", serial, q.index + 1, len(q.zones), msg)
            _hold(serial, q, HELD_NOT_STARTED)  # Continue in the app tries again
            return
    if ok:
        _broadcast(serial, get_status(serial))


def _start_zone(serial: str, q: ZoneQueue) -> tuple[bool, str]:
    zone = q.zones[q.index]
    wfile = gen3_wfile(serial)
    if wfile is None:
        return False, "robot not connected"

    cmd = {
        "cmd": "startCleaning",
        "params": {
            "category": CATEGORY_MAP,
            "mode": q.mode,
            "navigationMode": q.navigation_mode,
            "mapId": zone.map_id,
            "boundaryId": zone.boundary_id,
        },
    }
    logger.info("Zone queue for %s: starting zone %d/%d %r", serial, q.index + 1, len(q.zones), zone.name or zone.boundary_id)
    try:
        slot = send_and_wait(wfile, serial, cmd, COMMAND_TIMEOUT_S)
    except Exception as e:
        return False, f"failed to send startCleaning: {e}"

    if not slot.event.is_set():
        return False, "robot did not answer startCleaning"
    if slot.status == CONNECTION_LOST:
        return False, "robot not connected"
    try:
        reply = json.loads(slot.content)
    except Exception:
        reply = {}
    if slot.status != 200:
        return False, f"robot refused startCleaning: {reply.get('result', slot.content)}"
    # a leftover alert from an earlier run stays in every state until cleared; do not blame this zone for it
    with _lock:
        q.stale_alert = reply.get("alert")
        if q.alert == q.stale_alert:
            q.alert = None  # on_state already saw the reply
    return True, "ok"
