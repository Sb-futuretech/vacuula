"""A gen3 robot whose reported state does not move.

Seen on huugo (D7, 4.6.0) from 2026-12-07: it answered every state request and sent its state events
as usual, but always with the same content (idle, on its base, not charging, 95 %), also while it
cleaned. Nothing that waits for the robot to be busy works then: no live position and no track (live
reading starts when it reports cleaning), no zone in its runs, and a zone queue never goes on to its
next zone. Only switching the robot off and on again helps; nothing reaches it from here.

It shows when a run is uploaded: the robot cleaned from its start to its end, the server had its state
during that time, and none of it said it was busy. Then one notification (`state_stuck`), and not
again within REPEAT_S unless the robot was seen busy in between (it recovered and hung again).
"""
from __future__ import annotations

import logging
import threading
import time
from collections import deque

from sqlalchemy import select

from vacuula_server import notifications
from vacuula_server.db import get_session
from vacuula_server.gen3.protocol import STATE_BUSY, timestamp as _ts
from vacuula_server.models.notification import Notification

logger = logging.getLogger(__name__)

SLACK_S = 120          # the run's times are the robot's clock, the states' times this server's
MIN_RUN_S = 5 * 60     # shorter runs say too little (a state may just not have come in that time)
MIN_REPORTS = 2        # states received inside the run, else nothing is known about it
REPEAT_S = 24 * 3600
KEEP_S = 6 * 3600      # how long the times of received states are kept
SAMPLE_S = 20          # at most one kept time per this many seconds
FINISHED = {"complete", "canceled"}

_lock = threading.Lock()
_reports: dict[str, deque[float]] = {}  # serial -> times states came in (sampled)
_busy_at: dict[str, float] = {}         # serial -> when it last reported busy


def on_state(serial: str, data: dict) -> None:
    now = time.time()
    with _lock:
        if data.get("state") == STATE_BUSY:
            _busy_at[serial] = now
        times = _reports.setdefault(serial, deque())
        if not times or now - times[-1] >= SAMPLE_S:
            times.append(now)
        while times and times[0] < now - KEEP_S:
            times.popleft()


def stuck_in(serial: str, run: dict) -> bool:
    """True if the robot reported states during the finished `run` and none of them said busy."""
    start, end = _ts(run.get("start_at")), _ts(run.get("end_at"))
    if run.get("status") not in FINISHED or start is None or end is None or end - start < MIN_RUN_S:
        return False
    with _lock:
        busy = _busy_at.get(serial)
        inside = sum(1 for t in _reports.get(serial, ()) if start + SLACK_S <= t <= end - SLACK_S)
    if busy is not None and start - SLACK_S <= busy <= end + SLACK_S:
        return False
    return inside >= MIN_REPORTS


def run_uploaded(serial: str, run: dict) -> None:
    """After a run's upload: notify once if the robot's state hung through it."""
    if not stuck_in(serial, run):
        return
    logger.warning("Robot %s cleaned run %s but none of its states said so: its state seems to hang, switch the "
                   "robot off and on", serial, run.get("id"))
    with get_session() as db:
        last = db.execute(select(Notification.created_at).where(Notification.robot == serial,
                                                                Notification.kind == "state_stuck")
                          .order_by(Notification.id.desc()).limit(1)).scalar_one_or_none()
    with _lock:
        busy = _busy_at.get(serial)
    if last is not None and time.time() - last < REPEAT_S and (busy is None or busy < last):
        return
    notifications.add(serial, "state_stuck", run.get("id"), {"startAt": run.get("start_at"), "endAt": run.get("end_at")})
