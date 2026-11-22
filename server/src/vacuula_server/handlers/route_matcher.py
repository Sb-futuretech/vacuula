"""Shared routing utilities for handler pattern matching"""
from __future__ import annotations

import logging
import re
from typing import Callable, Optional, Tuple, List

# general
from .app import post_client_error, get_robots, get_maps, get_map, get_run, get_run_track, get_run_lidar, get_map_lidar, get_map_coverage, get_map_offsets, get_live_track, get_live_lidar, get_last_position, get_map_problems, get_map_floor, post_map, post_robot, get_runs, connect_robot, post_robot_command, get_server_info, get_zone_queue, post_zone_queue, post_zone_queue_resume, delete_zone_queue, post_drive_start, post_drive, post_drive_stop, get_notifications, get_telegram, put_telegram, post_telegram_chats, post_telegram_test, get_stats, get_pi_schedule, post_pi_schedule, put_pi_schedule, delete_pi_schedule, delete_floorplan, restore_floorplan
from .events import get_events
from vacuula_server.handlers.setup import get_cert, get_log, get_log_full

#gen4
import vacuula_server.gen4.app as gen4
# from gen4.app import delete_demote_floorplan, get_boundaries, get_test, post_boundaries, post_update_floorplan_in_unuse, post_update_floorplan_in_use

# gen3
from vacuula_server.gen3.handlers.beehive import post_links, persistent_maps, upload_init, upload_finish, post_life_stats, post_push_notifications
from vacuula_server.gen3.handlers.nucleo import nucleo_init
from vacuula_server.gen3.handlers.s3_upload import s3_upload

Handler = Callable[..., None]

logger = logging.getLogger(__name__)


# Route definitions: (method, pattern, handler)
NUCLEO_ROUTES: List[Tuple[str, str, Handler]] = [
    ("POST", "/vendors/neato/login", nucleo_init),
]

BEEHIVE_ROUTES: List[Tuple[str, str, Handler]] = [
    ("POST", "/links", post_links),
    ("POST", r"/(.+)/upload_jobs", upload_init),
    ("GET", "/persistent_maps", persistent_maps),
    ("PUT", r"/(.+)/upload_jobs/(.+)", upload_finish),
    ("POST", r"/runs/([^/]+)/life_stats", post_life_stats),
    ("POST", "/push_notifications", post_push_notifications),
]

APP_ROUTES: List[Tuple[str, str, Handler]] = [
    ("GET", "/api/cert", get_cert),
    ("GET", "/api/log", get_log),
    ("GET", "/api/log/full", get_log_full),
    ("GET", "/api/server", get_server_info),
    ("POST", "/api/client-error", post_client_error),
    ("GET", "/api/robots", get_robots),
    ("GET", "/api/events", get_events),
    ("GET", r"/api/robot/(.+)/connect", connect_robot),
    ("GET", r"/api/robot/(.+)/maps", get_maps),
    ("GET", r"/api/robot/([^/]+)/run/([^/]+)/track", get_run_track),
    ("GET", r"/api/robot/([^/]+)/run/([^/]+)/lidar", get_run_lidar),
    ("GET", r"/api/robot/([^/]+)/live-track", get_live_track),
    ("GET", r"/api/robot/([^/]+)/live-lidar", get_live_lidar),
    ("GET", r"/api/robot/([^/]+)/last-position", get_last_position),
    ("GET", r"/api/robot/(.+)/run/(.+)", get_run),
    ("GET", r"/api/robot/(.+)/runs", get_runs),
    ("GET", r"/api/robot/([^/]+)/maps/([^/]+)/problems", get_map_problems),
    ("GET", r"/api/robot/([^/]+)/maps/([^/]+)/lidar", get_map_lidar),
    ("GET", r"/api/robot/([^/]+)/maps/([^/]+)/coverage/([0-9]+)", get_map_coverage),
    ("GET", r"/api/robot/([^/]+)/maps/([^/]+)/offsets", get_map_offsets),
    ("GET", r"/api/robot/([^/]+)/maps/([^/]+)/floor", get_map_floor),
    ("GET", r"/api/robot/(.+)/maps/(.+)/boundaries", gen4.get_boundaries),
    ("GET", r"/api/robot/(.+)/maps/(.+)", get_map),
    ("POST", r"/api/robot/(.+)/maps/(.+)/promote", gen4.post_promote),
    ("POST", r"/api/robot/(.+)/maps/(.+)/boundaries", gen4.post_boundaries),
    ("POST", r"/api/robot/(.+)/maps/(.+)/use", gen4.post_update_floorplan_in_use),
    ("POST", r"/api/robot/(.+)/maps/(.+)/unuse", gen4.post_update_floorplan_in_unuse),
    ("POST", r"/api/robot/(.+)/maps/(.+)", post_map),
    ("GET", r"/api/robot/(.+)/zone-queue", get_zone_queue),
    ("POST", r"/api/robot/([^/]+)/zone-queue/resume", post_zone_queue_resume),
    ("POST", r"/api/robot/(.+)/zone-queue", post_zone_queue),
    ("DELETE", r"/api/robot/(.+)/zone-queue", delete_zone_queue),
    ("GET", r"/api/robot/(.+)/notifications", get_notifications),
    ("GET", r"/api/robot/(.+)/telegram", get_telegram),
    ("PUT", r"/api/robot/(.+)/telegram", put_telegram),
    ("POST", r"/api/robot/(.+)/telegram/chats", post_telegram_chats),
    ("POST", r"/api/robot/(.+)/telegram/test", post_telegram_test),
    ("GET", r"/api/robot/(.+)/stats", get_stats),
    ("GET", r"/api/robot/(.+)/pi-schedule", get_pi_schedule),
    ("POST", r"/api/robot/(.+)/pi-schedule", post_pi_schedule),
    ("PUT", r"/api/robot/(.+)/pi-schedule/(\d+)", put_pi_schedule),
    ("DELETE", r"/api/robot/(.+)/pi-schedule/(\d+)", delete_pi_schedule),
    ("POST", r"/api/robot/(.+)/drive/start", post_drive_start),
    ("POST", r"/api/robot/(.+)/drive/stop", post_drive_stop),
    ("POST", r"/api/robot/(.+)/drive", post_drive),
    ("POST", r"/api/robot/(.+)/command", post_robot_command),
    ("POST", r"/api/robot/(.+)", post_robot),
    ("DELETE", r"/api/robot/(.+)/maps/(.+)", delete_floorplan),
    ("PUT", r"/api/robot/(.+)/maps/(.+)", restore_floorplan),
]

S3_ROUTES: List[Tuple[str, str, Handler]] = [
    ("POST", "/", s3_upload),
]


def find_route(
    routes: List[Tuple[str, str, Handler]],
    method: str,
    path: str
) -> Tuple[Optional[Handler], List[str]]:
    """Find matching route and extract path parameters.
    
    Args:
        routes: List of (method, pattern, handler) tuples
        method: HTTP method (GET, POST, PUT, DELETE, etc.)
        path: Request path
    
    Returns:
        (handler, [path_params]) or (None, []) if not found
    """
    # Strip query string from path
    path = path.split('?')[0]
    
    for route_method, pattern, handler in routes:
        if route_method != method:
            continue
        
        # Check for exact match first
        if pattern == path:
            return handler, []
        
        # Check for regex pattern match
        match = re.match(f"^{pattern}$", path)
        if match:
            path_params = list(match.groups())
            return handler, path_params
    
    return None, []


def BrainslugHandler(ROUTES, req) -> None:
    handler, path_params = find_route(ROUTES, req.command, req.path)
    
    if handler:
        if path_params:
            handler(req, *path_params)
        else:
            handler(req)
    else:
        logger.error("No handler for %s %s", req.command, req.path)
        req.send_not_found()

