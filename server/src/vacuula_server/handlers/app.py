from __future__ import annotations
import re
import logging
from vacuula_server.conn import Gen2Gen3Conn
from vacuula_server.gen3.commands import send_command
from vacuula_server.gen3 import boundary_alias, disabled_boundaries
from vacuula_server.gen3 import zone_queue, manual_drive, stats, boundaries_cache, pi_schedule, live_position, floor_type, coverage_map
from vacuula_server import notifications, telegram
from vacuula_server.env import GEN3_PORT, GEN4_PORT, HA_INGRESS
from vacuula_server.constants import APP_VERSION, MAPS_DIR, MINIMUM_INSTALLER_VERSION
from vacuula_server.fork_version import FORK_COMMIT, FORK_VERSION
from vacuula_server.gen4.app import demote_floorplan
from vacuula_server.state import robot_connections, client_connections, pending_requests, PendingRequest, CONNECTION_LOST
from vacuula_server.handlers.events import robots_snapshot, notify_robots_changed, CLIENT_QUEUE_MAX
from vacuula_server.db import get_session
from vacuula_server.models.persistent_map import FloorPlan, PersistentMap
from vacuula_server.models.robot import Robot
from vacuula_server.models.run import Gen4__Run, Gen3__Run
from sqlalchemy import select, update
from vacuula_server.generation import Generation, get_robot_by_serial
import json
import queue
import os
from vacuula_server.gen4.handlers import robot_send_request
from vacuula_server.server_tz import server_timezone, utc_offset_minutes

from typing import TYPE_CHECKING, Sequence
if TYPE_CHECKING:
    from vacuula_server.handlers.router import RouterHandler



# Longest wait for a robot to answer a command before the HTTP request fails
COMMAND_TIMEOUT_S = 30
logger = logging.getLogger(__name__)

def post_client_error(req: RouterHandler) -> None:
    """POST /client-error - a page of the web app crashed: its error into this server's log"""
    if not (data := req.read_json()): return
    logger.warning("Web app crashed at %s: %s\n%s\ncomponents:%s\nbrowser: %s",
                   str(data.get("url"))[:200], str(data.get("message"))[:500], str(data.get("stack"))[:3000],
                   str(data.get("component"))[:2000], str(data.get("userAgent"))[:200])
    req.send_ok()


def get_server_info(req: RouterHandler) -> None:
    """GET /server - static facts about this server the web app or installer needs."""
    tz = server_timezone()
    req.send_ok({
        "version": APP_VERSION,
        "fork_version": FORK_VERSION,
        "fork_commit": FORK_COMMIT,
        "min_installer_version": MINIMUM_INSTALLER_VERSION,
        "gen3_port": GEN3_PORT,
        "gen4_port": GEN4_PORT,
        "ha_ingress": HA_INGRESS,
   
        "timezone": tz,
        "utc_offset_minutes": utc_offset_minutes(tz),
    })


def get_robots(req: RouterHandler) -> None:
    """GET /robots - list all robots with connection status (empty object when none)"""
    req.send_ok(robots_snapshot(req.only_serial))


def get_maps(req: RouterHandler, serial: str) -> None:
    """GET /robot/<serial>/maps - list all maps to user"""

    table = PersistentMap if '-' in serial else FloorPlan

    with get_session() as session:
        maps: Sequence[PersistentMap | FloorPlan] = session.execute(
            select(table)
            .where(table.robot == serial, table.in_maps_list == True)

        ).scalars().all()

    data = [
        {
            column.name: getattr(x, column.name)
            for column in table.__table__.columns
        }
        for x in maps
    ]

    req.send_ok(data)


def get_map(req: RouterHandler, serial: str, map_id: str) -> None:
    """GET /robot/<serial>/maps/<map_id> - return map data to user"""
    file = MAPS_DIR / serial / str(map_id) / "floormap.json"

    table = PersistentMap if '-' in serial else FloorPlan

    with get_session() as session:
        floorplan = session.get(table, map_id)

    if not os.path.isfile(file):
        req.send_not_found("Map not found")
        return

    try:
        with open(file, 'r') as f:
            data = json.load(f)
    except Exception:
        req.send_internal_error("Failed to read map")
        return
    

    ## TODO: quickfix hack to get data to fe, rework later...
    if floorplan is None:
        req.send_not_found("Map not found")
        return
    elif floorplan is not None:
        data["in_maps_list"] = floorplan.in_maps_list
        data["base"] = floorplan.base

    req.send_ok(data)

def post_map(req: RouterHandler, serial: str, map_id: str) -> None:
    """POST /robot/<serial>/maps/<map_id> - update map data"""
    if not (data := req.read_json()): return

    name = data.get("name")
    enabled = data.get("enabled")

    if name is None or enabled is None:
        return req.send_bad_request("name and enabled are required")

    with get_session() as session:
        session.execute(
            update(PersistentMap)
            .where(PersistentMap.id == map_id, PersistentMap.robot == serial)
            .values(name=name, enabled=enabled)
        )

        session.execute(
            update(FloorPlan)
            .where(FloorPlan.id == map_id, FloorPlan.robot == serial)
            .values(name=name)
        )
        session.commit()
    
    req.send_ok()

def post_robot(req: RouterHandler, serial: str) -> None:
    """POST /robot/<serial> - update robot"""
    if not (data := req.read_json()): return

    name = data.get("name")

    if name is None:
        return req.send_bad_request("name is required")

    with get_session() as session:
        session.execute(
            update(Robot)
            .where(Robot.serial == serial)
            .values(name=name)
        )
        session.commit()

    notify_robots_changed()
    req.send_ok()

def get_runs(req: RouterHandler, serial: str) -> None:
    """GET /robot/<serial>/runs - list all runs to user"""

    table = Gen3__Run if '-' in serial else Gen4__Run

    with get_session() as session:
        runs = session.execute(
            select(table)
            .where(table.robot == serial)
        ).scalars().all()

    data = [
        {
            column.name: getattr(run, column.name)
            for column in table.__table__.columns
        }
        for run in runs
    ]

    req.send_ok(data)

def get_run(req: RouterHandler, serial: str, run_id: str) -> None:
    """GET /robot/<serial>/run/<run_id> - list all runs to user"""
    file = MAPS_DIR / serial / str(run_id) / "runmap.json"

    if not os.path.isfile(file):
        req.send_not_found("Map not found")
        return

    try:
        with open(file, 'r') as f:
            data = json.load(f)
    except Exception:
        req.send_internal_error("Failed to read map")
        return

    req.send_ok(data)


def delete_floorplan(req: RouterHandler, serial: str, map_id: str) -> None:
    """DELETE /robot/<serial>/maps/<map_id> - delete floorplan"""
    # gen3 remove from list, gen4 demote it and remove from list
    gen3Robot = True if '-' in serial else False

    if gen3Robot:
        with get_session() as session:
            session.execute(
                update(PersistentMap)
                .where(
                    PersistentMap.robot == serial,
                    PersistentMap.id == map_id,
                )
                .values(in_maps_list=False, enabled=False)
            )

            session.commit()
    else:
        ok, msg = demote_floorplan(serial, map_id)
        if not ok:
            req.send_bad_request(msg)
            return

    req.send_ok()

def restore_floorplan(req: RouterHandler, serial: str, map_id: str) -> None:
    """PUT /robot/<serial>/maps/<map_id> - restore floorplan"""
    # if floormap is still on robot, we can restore it back to the maps list!
    if '-' not in serial:
        req.send_bad_request()
        return

    with get_session() as session:
        session.execute(
            update(PersistentMap)
            .where(
                PersistentMap.robot == serial,
                PersistentMap.id == map_id,
            )
            .values(in_maps_list=True)
        )

        session.commit()

    req.send_ok()

def get_live_track(req: RouterHandler, serial: str) -> None:
    """GET /robot/<serial>/live-track - the way of the gen3 clean running now (gen3/live_position.py),
    for an app that opens or reloads during it; null when there is none"""
    req.send_ok(live_position.live_track(serial))


def get_live_lidar(req: RouterHandler, serial: str) -> None:
    """GET /robot/<serial>/live-lidar - what the gen3 robot's lidar saw in the clean running now
    (gen3/live_position.live_lidar): the grid so far as a PNG, its pose and way; null when there is none"""
    req.send_ok(live_position.live_lidar(serial))


def get_last_position(req: RouterHandler, serial: str) -> None:
    """GET /robot/<serial>/last-position - where the gen3 robot was last shown on its map, also when it
    is not cleaning (gen3/live_position.py); null when it never was"""
    req.send_ok(live_position.last_seen(serial))


def get_map_problems(req: RouterHandler, serial: str, map_id: str) -> None:
    """GET /robot/<serial>/maps/<map_id>/problems - bumps, tilts, getting lost or stuck recorded on a
    gen3 map over the last runs, in map cells (gen3/live_position.py)"""
    req.send_ok(live_position.problems(serial, map_id))


def get_map_floor(req: RouterHandler, serial: str, map_id: str) -> None:
    """GET /robot/<serial>/maps/<map_id>/floor - floor type per cell of a gen3 map (hard, runner, high
    pile) from the brush load over the runs, and carpet areas to offer as zones (gen3/floor_type.py)"""
    req.send_ok(floor_type.floor(serial, map_id))


def get_run_track(req: RouterHandler, serial: str, run_id: str) -> None:
    """GET /robot/<serial>/run/<run_id>/track - the way a gen3 run drove, from its black box, in the
    cells of its run map (gen3/live_position.py); 404 for runs without one"""
    if not re.fullmatch(r"[0-9A-Za-z:.\-]+", serial) or not re.fullmatch(r"[0-9A-Za-z:.\-]+", run_id):
        req.send_not_found("Track not found")
        return
    file = MAPS_DIR / serial / run_id / "track.json"
    try:
        data = json.loads(file.read_text())
    except (OSError, ValueError):
        req.send_not_found("Track not found")
        return
    req.send_ok(data)


def get_map_coverage(req: RouterHandler, serial: str, map_id: str, last: str) -> None:
    """GET /robot/<serial>/maps/<map_id>/coverage/<n> - in how many of the gen3 map's last n runs each
    cell was cleaned (gen3/coverage_map.py: worked out once per run and kept); 404 without the map"""
    if not re.fullmatch(r"[0-9A-Za-z:.\-]+", serial) or not re.fullmatch(r"[0-9A-Za-z:.\-]+", map_id):
        req.send_not_found("Map not found")
        return
    try:
        data = coverage_map.heatmap(serial, map_id, min(100, max(1, int(last))))
    except Exception:
        logger.exception("Coverage of %s, map %s not worked out", serial, map_id)
        data = None
    if data is None:
        req.send_not_found("Map not found")
        return
    req.send_ok(data)


def get_map_offsets(req: RouterHandler, serial: str, map_id: str) -> None:
    """GET /robot/<serial>/maps/<map_id>/offsets - where each of the gen3 map's runs lies on it
    (gen3/coverage_map.offsets: {run id: [dx, dy]} or null for runs not on it); 404 without the map"""
    if not re.fullmatch(r"[0-9A-Za-z:.\-]+", serial) or not re.fullmatch(r"[0-9A-Za-z:.\-]+", map_id):
        req.send_not_found("Map not found")
        return
    try:
        data = coverage_map.offsets(serial, map_id)
    except Exception:
        logger.exception("Run offsets of %s, map %s not worked out", serial, map_id)
        data = None
    if data is None:
        req.send_not_found("Map not found")
        return
    req.send_ok(data)


def get_map_lidar(req: RouterHandler, serial: str, map_id: str) -> None:
    """GET /robot/<serial>/maps/<map_id>/lidar - what the lidar saw over all runs on a gen3 map
    (gen3/lidar_map.py): fixed, movable and free as a grey PNG and where it lies on the map; 404 without"""
    if not re.fullmatch(r"[0-9A-Za-z:.\-]+", serial) or not re.fullmatch(r"[0-9A-Za-z:.\-]+", map_id):
        req.send_not_found("Lidar map not found")
        return
    try:
        data = live_position.map_lidar(serial, map_id)
    except Exception as e:
        logger.warning("Lidar map of %s not readable: %s", map_id, e)
        data = None
    if data is None:
        req.send_not_found("Lidar map not found")
        return
    req.send_ok(data)


def get_run_lidar(req: RouterHandler, serial: str, run_id: str) -> None:
    """GET /robot/<serial>/run/<run_id>/lidar - what the lidar saw in a gen3 run (gen3/lidar.py), like
    live-lidar; 404 for runs without one"""
    if not re.fullmatch(r"[0-9A-Za-z:.\-]+", serial) or not re.fullmatch(r"[0-9A-Za-z:.\-]+", run_id):
        req.send_not_found("Lidar not found")
        return
    try:
        data = live_position.run_lidar(serial, run_id)
    except Exception as e:
        logger.warning("Lidar of run %s not readable: %s", run_id, e)
        data = None
    if data is None:
        req.send_not_found("Lidar not found")
        return
    req.send_ok(data)


def connect_robot(req: RouterHandler, serial: str) -> None:
    """GET /robots/{serial}/connect - SSE stream for client"""
    if get_robot_by_serial(serial) is None:
        req.send_not_found("Robot not found")
        return

    req.send_response(200)
    req.send_header("Content-Type", "text/event-stream")
    req.send_header("Cache-Control", "no-cache")
    req.send_header("Connection", "keep-alive")
    req.end_headers()

    q: queue.Queue = queue.Queue(maxsize=CLIENT_QUEUE_MAX)
    conn = {"client": "test", "serial": serial, "queue": q}
    client_connections.append(conn)

    try:
        req.wfile.write(b": keepalive\n\n")
        req.wfile.flush()
        while True:
            # Heartbeat every 15 seconds
            try:
                frame = q.get(timeout=15)
            except queue.Empty:
                frame = b": keepalive\n\n"
            req.wfile.write(frame)
            req.wfile.flush()

    except (BrokenPipeError, ConnectionResetError, OSError):
        logger.info("Web app disconnected: %s", serial)

    finally:
        if conn in client_connections:
            client_connections.remove(conn)

def _send_quietly(write):
    # Run a client-socket write; swallow the error if the client already hung up.
    # A vanished browser shouldn't become a noisy traceback - and now that replies
    # are delivered from this handler thread, it can't affect anything else either.
    try:
        write()
    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
        pass

def _with_disabled_lines(serial: str, data: dict, content):
    """A boundary list for the app with the switched-off no-go lines the robot never got."""
    try:
        return disabled_boundaries.add_back(serial, data, content)
    except Exception:
        logger.exception("Could not add switched-off no-go lines for %s", serial)
        return content

def _rollback_disabled_lines(serial: str, data: dict, kept_before) -> None:
    try:
        disabled_boundaries.rollback(serial, data, kept_before)
    except Exception:
        logger.exception("Could not roll back switched-off no-go lines for %s", serial)

def post_robot_command(req: RouterHandler, serial: str) -> None:
    """POST /robots/{serial}/command - send command to robot"""
    if not (data := req.read_json()): return

    if get_robot_by_serial(serial) is None:
        req.send_not_found("Robot not found")
        return

    # gen3 zones / no-go lines kept on the server (also answered while the robot is offline)
    if '-' in serial and (cached := boundaries_cache.cached_reply(serial, data)) is not None:
        req.send_response_data(_with_disabled_lines(serial, data, cached), True, 200)
        return

    if serial not in robot_connections:
        req.send_bad_request("Robot not connected")
        return

    conn = robot_connections[serial]
    # switched-off no-go lines stay on the server: a D7 would obey them anyway (vacuula#95)
    to_send = disabled_boundaries.strip(data) if conn.gen == Generation.GEN3 else data
    # a set whose answer passes ~2044 bytes makes a D7 hang up or stop answering until restarted
    if conn.gen == Generation.GEN3 and (size := boundary_alias.too_big(serial, to_send)) is not None:
        req.send_bad_request(f"too many zones / lines for the robot: its answer would be {size} bytes "
                             f"(limit {boundary_alias.REPLY_LIMIT})")
        return
    slot = PendingRequest()
    kept_before = None
    if (conn.gen == Generation.GEN4):
        # gen4
        req_id, err = robot_send_request(conn, data, slot)
        if err:
            _send_quietly(lambda: req.send_error_response(502, "Failed to send command to robot"))
            return
    elif (conn.gen == Generation.GEN3) and isinstance(conn.conn, Gen2Gen3Conn):
        # gen3
        # any manual start/stop/dock takes over from a running zone queue
        zone_queue.on_command(serial, data.get("cmd"))
        try:
            kept_before = disabled_boundaries.store(serial, data)
        except Exception:
            logger.exception("Could not store switched-off no-go lines for %s", serial)
            req.send_internal_error("Could not store switched-off no-go lines")
            return
        logger.debug("Sending command to robot %s: %s", serial, to_send)
        try:
            req_id = send_command(conn.conn.wfile, serial, to_send, slot)
        except Exception:
            _rollback_disabled_lines(serial, data, kept_before)
            _send_quietly(lambda: req.send_error_response(502, "Failed to send command to robot"))
            return
    else:
        req.send_bad_request("Unsupported robot generation")
        return

    key = str(req_id)
    slot.event.wait(COMMAND_TIMEOUT_S)
    pending_requests.pop(key, None)
    if slot.event.is_set() and slot.status == CONNECTION_LOST:
        _send_quietly(lambda: req.send_bad_request("Robot not connected (its connection closed before it answered)"))
    elif slot.event.is_set():
        content = slot.content
        if conn.gen == Generation.GEN3:
            if slot.status == 400:  # the robot refused the save and kept its old list
                _rollback_disabled_lines(serial, data, kept_before)
            elif slot.status == 200:
                content = _with_disabled_lines(serial, data, content)
            boundaries_cache.remember(serial, data, content, slot.status)
        _send_quietly(lambda: req.send_response_data(content, True, slot.status))
    else:
        _send_quietly(lambda: req.send_error_response(504, "Robot did not answer in time"))
    
    

def get_zone_queue(req: RouterHandler, serial: str) -> None:
    """GET /robot/<serial>/zone-queue - zones still queued for a gen3 robot (null when idle)"""
    req.send_ok({"queue": zone_queue.get_status(serial)})

def post_zone_queue(req: RouterHandler, serial: str) -> None:
    """POST /robot/<serial>/zone-queue - clean several gen3 zones one after another

    body: {"zones": [{"mapId", "boundaryId", "name"?}], "mode", "navigationMode"}
    """
    if not (data := req.read_json()): return

    if get_robot_by_serial(serial) is None:
        return req.send_not_found("Robot not found")
    conn = robot_connections.get(serial)
    if conn is None or conn.gen != Generation.GEN3:
        return req.send_bad_request("Robot not connected or not gen3")

    try:
        zones = [zone_queue.Zone(str(z["mapId"]), str(z["boundaryId"]), str(z.get("name") or "")) for z in data["zones"]]
        mode = int(data["mode"])
        navigation_mode = int(data["navigationMode"])
    except (KeyError, TypeError, ValueError):
        return req.send_bad_request("zones (mapId, boundaryId), mode and navigationMode are required")
    if not zones:
        return req.send_bad_request("zones must not be empty")

    ok, msg = zone_queue.start(serial, zones, mode, navigation_mode)
    if not ok:
        return _send_quietly(lambda: req.send_error_response(502, msg))
    _send_quietly(lambda: req.send_ok({"queue": zone_queue.get_status(serial)}))

def post_zone_queue_resume(req: RouterHandler, serial: str) -> None:
    """POST /robot/<serial>/zone-queue/resume - a queue held after an error: its zone again from the start"""
    ok, msg = zone_queue.resume(serial)
    if not ok:
        return _send_quietly(lambda: req.send_error_response(502, msg))
    _send_quietly(lambda: req.send_ok({"queue": zone_queue.get_status(serial)}))

def delete_zone_queue(req: RouterHandler, serial: str) -> None:
    """DELETE /robot/<serial>/zone-queue - drop the remaining zones (the current run continues)"""
    zone_queue.skip(serial)
    req.send_ok()


def post_drive_start(req: RouterHandler, serial: str) -> None:
    """POST /robot/<serial>/drive/start - manual mode: the server connects to the robot's drive socket"""
    if get_robot_by_serial(serial) is None:
        return req.send_not_found("Robot not found")
    zone_queue.cancel(serial, "manual drive started")
    ok, msg = manual_drive.start(serial)
    if not ok:
        return _send_quietly(lambda: req.send_error_response(502, msg))
    _send_quietly(lambda: req.send_ok())

def post_drive(req: RouterHandler, serial: str) -> None:
    """POST /robot/<serial>/drive - {"combo": "forward"|...} to move, {"command": "vacuum-on"|...} for the motors"""
    if not (data := req.read_json()): return
    status, msg = manual_drive.send(serial, data)
    if status != 200:
        return req.send_error_response(status, msg)
    req.send_ok()

def post_drive_stop(req: RouterHandler, serial: str) -> None:
    """POST /robot/<serial>/drive/stop - stop and leave manual mode"""
    manual_drive.stop(serial)
    req.send_ok()

def get_notifications(req: RouterHandler, serial: str) -> None:
    """GET /robot/<serial>/notifications - the newest notifications of a robot (notification centre)"""
    req.send_ok(notifications.recent(serial))

def get_pi_schedule(req: RouterHandler, serial: str) -> None:
    """GET /robot/<serial>/pi-schedule - schedule entries the server runs itself (gen3)"""
    req.send_ok(pi_schedule.entries(serial))

def post_pi_schedule(req: RouterHandler, serial: str) -> None:
    """POST /robot/<serial>/pi-schedule - add one

    body: {"days": [0..6, 0 = Sunday], "startTime": "HH:MM" (server time), "mode", "navigationMode",
           "zones": [{"mapId", "boundaryId", "name"?}] (empty: whole map)}
    """
    if not (data := req.read_json()): return
    if '-' not in serial or get_robot_by_serial(serial) is None:
        return req.send_not_found("Gen3 robot not found")
    entry, msg = pi_schedule.validate(data)
    if entry is None:
        return req.send_bad_request(msg)
    req.send_ok(pi_schedule.add(serial, entry))

def put_pi_schedule(req: RouterHandler, serial: str, entry_id: str) -> None:
    """PUT /robot/<serial>/pi-schedule/<id> - change one; body as for POST, plus "enabled" (off: kept, not run)"""
    if not (data := req.read_json()): return
    entry, msg = pi_schedule.validate(data)
    if entry is None:
        return req.send_bad_request(msg)
    if not entry_id.isdigit() or (updated := pi_schedule.update(serial, int(entry_id), entry)) is None:
        return req.send_not_found("Schedule entry not found")
    req.send_ok(updated)

def delete_pi_schedule(req: RouterHandler, serial: str, entry_id: str) -> None:
    """DELETE /robot/<serial>/pi-schedule/<id>"""
    if not entry_id.isdigit() or not pi_schedule.remove(serial, int(entry_id)):
        return req.send_not_found("Schedule entry not found")
    req.send_ok()

def get_telegram(req: RouterHandler, serial: str) -> None:
    """GET /robot/<serial>/telegram - the robot's Telegram settings (never the token, only the bot's name)"""
    req.send_ok(telegram.settings(serial))

def put_telegram(req: RouterHandler, serial: str) -> None:
    """PUT /robot/<serial>/telegram - change them

    body, every key optional: {"token": "<bot token>" ("" removes bot and chat), "chatId", "chatName",
                               "kinds": [error | alert | offline | online | run_done | schedule], "enabled"}
    """
    if (data := req.read_json()) is None: return
    if get_robot_by_serial(serial) is None:
        return req.send_not_found("Robot not found")
    updated, msg = telegram.update(serial, data)
    if updated is None:
        return req.send_bad_request(msg)
    req.send_ok(updated)

def post_telegram_chats(req: RouterHandler, serial: str) -> None:
    """POST /robot/<serial>/telegram/chats - chats that wrote to the robot's bot lately, to pick one"""
    chats, msg = telegram.find_chats(serial)
    if chats is None:
        return req.send_bad_request(msg)
    req.send_ok(chats)

def post_telegram_test(req: RouterHandler, serial: str) -> None:
    """POST /robot/<serial>/telegram/test - send a test message to the robot's chat"""
    ok, msg = telegram.send_test(serial)
    if not ok:
        return req.send_bad_request(msg)
    req.send_ok()

def get_stats(req: RouterHandler, serial: str) -> None:
    """GET /robot/<serial>/stats - cleaning statistics (gen3 only)"""
    if '-' not in serial:
        return req.send_bad_request("Statistics are only available for gen3 robots")
    req.send_ok(stats.gen3_stats(serial))
