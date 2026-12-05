# About this fork

This is a fork of [Vacuula](https://github.com/vacuula/vacuula) by Philip, the custom server for
Neato robot vacuums whose cloud is gone. It follows upstream closely (currently based on
**1.1.1**) and adds features and fixes on top, mostly for **Gen3 robots**.

Everything here was built and tested on a **Neato Botvac D7 Connected, firmware 4.5.3-189**, since
sb 1.4.0 also on a second D7 with **firmware 4.6.0-72** (a second household on the same server). Other
Gen3 models (D3–D6) will probably behave similarly, but have not been tested. Gen4 robots (D8–D10)
run the upstream code paths; most additions are Gen3 only.

Changes that make sense for everyone are kept on their own branches cut from upstream, so they can
be offered back as pull requests.

## What this fork adds

### Cleaning
- **Several zones in one go (Gen3).** The D7 accepts a `startCleaning` with several `boundaryIds`
  but ignores them and cleans the whole map. The server keeps a zone queue instead and starts the
  zones one after another (`/api/robot/<serial>/zone-queue`), with the cleaning mode of your choice.
- **Zone progress on the home page:** which zone is running, which are done, a *Skip rest* button
  (the running zone is finished and still shown), and afterwards which zones could not be reached
  and why.
- **Manual drive (Gen3)**, like the old Neato app: hold an arrow to drive, left/right turn on the
  spot, with forward they curve; vacuum, brush and turbo toggles; arrow keys on a keyboard. The
  server holds the robot's drive socket, browsers cannot sign it themselves.
- **A zone queue waits after a robot error** (path blocked, stuck) instead of dropping the rest:
  it goes on when the robot does, or with *Continue*.
- **Starting a house clean away from the base asks first:** the robot can't recharge and only
  returns to where it started. A queue held away from the base says to put it on the base first (a
  zone only starts from there).
- Spot cleaning says that the D7 cleans the area in front of it.
- Deep navigation can no longer be combined with Eco (the robot rejects it).
- Schedule: several days at once with presets (daily, weekdays, weekend).
- **Schedule entries the robot cannot keep** (Extra Care / Deep, several zones) are run by the
  server: the schedule page decides on save. A robot entry within 15 minutes of such an entry is
  its fallback: the server switches the robot's schedule off around its own start (noted in the
  bell), so without the server the robot still cleans.
- Schedule times are local time (the server's timezone). A D7 set up without a timezone runs its
  schedule in UTC, so the server converts them, and moves the robot's events after a DST switch so
  8:00 stays 8:00. A robot set up with a timezone (newer installer) is recognised at its first
  scheduled run: the conversion is switched off for it and its events are moved back.

### Map
- **Desktop layout** from 900 px: side navigation, wider pages; the map page shows its panel next
  to the map instead of over it.
- Smooth wheel and trackpad-pinch zoom, zoom buttons, double-click and `+` / `-` / `0` keys.
- **Draw zones with the mouse**: click to add points, click a point to select it, arrow keys move it
  5 cm (shift: 25 cm), Backspace removes it, Enter closes the zone. The 10-point limit of Gen3 is
  enforced (the robot silently drops the rest).
- **Coverage heatmap** on the map page: how often each part of the floor was cleaned in the last
  10 / 30 runs, and which free floor no run reached.
- **Problem spots without clutter** (Gen3): bumps are a soft orange haze that darkens where the
  robot bumps often, the other problems (stuck, lost, tilted, …) are symbols grouped by zoom with a
  count, and each kind is a chip with its count to switch it on and off.
- **Turn the map**: two fingers on the phone, two fingers on a Mac trackpad (Safari), the turn
  buttons (15°) or `[` / `]`. It snaps to quarter turns, labels stay upright, and the angle is kept
  per map on the device. Pinch zoom on the phone is steady now (no jumps, no double zoom on iOS).
- **Colours by meaning** on the map and in runs: cleaned violet, missed red, bumps light blue,
  movable things yellow; walls keep the theme's colour.
- The map page's list shows **no-go lines and no-go zones under the zone they lie in.**
- **Switched-off no-go lines really are off (Gen3).** The D7 keeps the `enabled` flag but obeys
  the line anyway, so the server keeps switched-off lines itself and never sends them to the robot;
  the app still shows them, switched off. They take no room in the 2044-byte limit either. Based on
  upstream PR #133.
- **More zones per map** (Gen3): the robot keeps only a short form of each zone and line (a short
  id, no name or colour, 3 decimals), the server the real ones; a map's zones take about a quarter
  less room, e.g. 1928 → 1400 bytes. The server refuses a save the robot could not take.
- **Move a zone point by hand** while drawing: tap it, then drag it (finger or mouse; the map stays
  still, only the selected point moves). Arrows in the point box move it 1, 5 or 10 cm (held:
  repeat), also on a turned map; the coordinate fields no longer make iPhone zoom into the page.
- **The map's sheet** (phone) is as tall as its content, at most 88 % of the map (60 % while
  editing a zone), and slides closed to its handle: a zone's buttons are no longer cut off, also
  in the installed app.

### Live position and black box (Gen3)
- **Where the robot is, live on the map** while it cleans, with the way it took, read from the
  robot's own black box log over WLAN (needs the black box key and the port opened by the
  installer). The robot is drawn as your mascot, turned the way it faces.
- **Outside a run** it sits on its dock, or stands faded where it was last seen ("Last here,
  14:32") when it stopped away from the dock. The robot logs its position only while cleaning.
- Each run's **track** as a line, its **cleaned share**, **problem spots** (bumps, tilts, lost
  position, stuck, failed docking) and the **floor type** from the brush load (carpet areas offered
  as zones).
- The position on the map is learnt per map from the run maps' start and end marks (median of the
  last runs; a moved dock restarts it).

### Whole app
- **What's new**: after an update the app shows once per device what changed (newest first), and
  again from *Settings → Vacuula → What's new*. German and English.

### Lidar (Gen3)
- **What the robot sees, live:** its lidar scan on the map while it cleans, also on its own for a
  robot without a stored map. Read from the black box like the live position.
- **Each run's lidar picture** (2 cm grid), kept on the server and shown in the run (*Map* /
  *Lidar*). Runs from before are read afterwards from the robot's black box files.
- **A lidar map per map** over its runs: fixed walls, things that move (furniture, doors) and free
  floor. Runs whose walls lie more than 2.5 cm off are left out.
- **What changed in a run:** new obstacles (30 cm and more) and closed doors (found by their place
  between fixed walls, not by their shape), listed in the run and framed on its lidar picture.

### Home page
- Optional **map of the last cleaning** instead of the mascot (*Settings → Home page*): the covered
  area, walls, zones (the cleaned ones highlighted), dock, start flag and the mascot where the robot
  ended; swipe or use the arrows to flip through the last 20 runs.
- Gen3 battery is polled (the robot only pushes state changes).
- Swiping through the last runs shows each at once: the coverage of every run is worked out once on
  the server and kept, the runs next to the one shown are loaded ahead, and pages load in about
  half the time (shared robot reads, zones in parallel, gzip).
- Narrow phones: the control buttons shrink instead of running off the screen.

### Fixes
- Concurrent commands to a Gen3 robot are serialised (shared request ids and interleaved socket
  writes made the robot disconnect).
- Run maps that end away from the dock no longer fail to upload.
- Zones and no-go lines of gen3 maps are kept on the server, so pages load without asking the
  robot each time and show them while it is offline.
- Gen3 dock position is taken from the run map's dock marker only (it used to be mixed with the
  start position).
- Gen3 run maps: the background is no longer drawn as path (whole map tinted).
- Names the robot stored escaped before upstream's UTF-8 fix (`B\\u00fcro`) are shown and saved
  as real text again.
- Battery cycles / model in the settings are fetched again when the first request fails.
- The robot's `life_stats` and `push_notifications` requests are answered and logged (they used to
  return 404).
- A Gen3 robot that keeps its connection open but stops answering (seen on firmware 4.6.0) is asked
  for its state after 2 silent minutes; after two unanswered asks the server closes the connection
  and the robot connects again.
- Each Gen3 problem code has its own text (several shared one, e.g. *picked up* and *tilted at the
  start* both said *Put me down on the floor*).
- Floor type thresholds are relative to each robot's own hard floor load (a second D7 with a
  heavier brush showed nearly all floors as runner).
- A page that crashes shows its error instead of a black app and reports it to the server log.

## What we learned about the D7
Useful if you work on Gen3 support yourself:

- `startCleaning` with `boundaryIds` is accepted and ignored; only one `boundaryId` per run works.
- Schedule events only keep `mode`, `day`, `startTime`, one `boundaryId` and its `mapId`
  (checked with `build/pi/d7_schedule_test.py`). `navigationMode` (Deep, Extra Care), `modifier`,
  `category`, spot size and `boundaryIds` are dropped silently, and `setSchedule` still answers `ok`. `getSchedule` right after `setSchedule`
  can return the old list for a few seconds.
- The mapping run (`startPersistentMapExploration`) vacuums: it runs as a house clean.
- Zones and no-go lines (`setMapBoundaries`, measured with `build/pi/d7_boundary_test.py` on the
  branch `test/d7-boundary-limit`):
  - At most **10 points per zone or line.** An 11th is dropped silently, and the answer is still
    `ok`.
  - The robot answers a save with all boundaries of the map. If that answer would be longer than
    **2044 bytes** (2044 worked, 2045 did not), it sends nothing and closes the connection.
  - The answer is compact JSON without the zones' `relevancy`, with a space after `"data":`,
    `"boundaries":` and `"vertices":`. Coordinates are rounded to 4 decimals without trailing
    zeros; names are raw UTF-8 (umlauts take 2 bytes). A line with 2 points and a 4-letter name
    takes about 156 bytes, every further point 16.
  - Zone points too close together (about 0.007 of the map) give `bad_request`, and nothing is
    saved. Zones saved without `relevancy` give `bad_request` too.
  - Ids need not be uuids: short ids (`a`, `s0`) are kept and echoed exactly, so are empty names,
    3-decimal coordinates and an empty `color` - but the `color` field must be there (`bad_request`
    without it). A name of 142 characters gives `bad_request`. Checked on both D7s on 2026-11-15/16.
  - Firmware 4.6.0-72 has the same limit (2045 bytes worked with a 3-digit request id, 2048 did
    not), but over it the robot **keeps the connection open and answers nothing** until the server
    closes it, instead of hanging up.
- Mode combinations (checked with `build/pi/d7_mode_test.py`): spot cleaning accepts everything
  but always runs Eco with normal navigation; zone cleaning takes every combination except Eco +
  Deep (`invalid_entry`, the same as for house cleaning).
- Scheduled starts run as map cleaning on the stored map, so with its no-go lines.
- A no-go line saved with `"enabled": false` still blocks the robot (vacuula/vacuula#95). Measured
  on sb1 on 2026-12-05 with a line across a small zone: switched on, 16 % of the area behind it
  cleaned (only next to the line); left out of the robot's list, 100 %.
- `getLocalStats` answers `command_not_found`; `life_stats` uploads are empty.
- The robot has no timezone: schedule events (`day`, `startTime`) are UTC. Started without a
  `mapId`, a map run first tries the last used floor plan (`nav_floorplan_localization_fail` if the
  robot now stands at another base).
- RunMap pixel values: `128` background, a thin `3` track of the robot's centre, and 4×4 marker
  blocks: `100` dock (only in completed runs), `150` start (its first position on the map after
  leaving the dock) and `200` end position (checked against the black box over 14 runs). FloorMap and RunMap of a run have the same size and line up cell for cell.
  A run's grid only covers the part of its stored map it reached (smaller with doors closed); the
  run names the map in `persistent_map_id`, and the app places it by matching the walls.
- Black box (decrypted with the robot's key): packet type 1 is the robot's own position estimate
  (x, y, heading), about **525,000 units per map cell**; type 44 the motors (6 × 7 int32: wheels,
  main brush with load and rpm, vacuum, lidar, side brush); type 8 text. Positions are logged only
  while a run is active (not idle, not paused). After leaving the dock the robot moves about 8
  cells in its own frame, then jumps onto its map. "Using Map ID … to begin persistent cleaning"
  names the map; the state's `cleaning.mapId` does too while it cleans.
- Manual drive: `getRobotManualCleaningInfo` returns the robot's IP and port (8081). The robot then
  accepts a WebSocket at `ws://<ip>:8081/drive` with `Authorization: NEATOAPP <hmac>`, where the
  HMAC-SHA256 is over `lowercase(serial) + "\n" + date + "\n"` with the robot's secret, and a
  matching `Date` header. Messages: `{"combo": "forward" | "back" | "stop" | "arc-left" | "arc-right"
  | "pivot-left" | "pivot-right"}` (repeat while moving) and `{"command": "vacuum-on" | ...}`.

## Running it
This fork has no published image; build it yourself. Set up the robot with the upstream
[installer](README.md#configure-the-robot) as usual.

Copy both compose files from [`build/docker`](build/docker) into one folder on your server:
- [`compose.yaml`](build/docker/compose.yaml): this fork, image `vacuula:sb` built by `deploy.sh`.
- [`docker-compose.upstream.yaml`](build/docker/docker-compose.upstream.yaml): upstream's original
  file with the official image.

Both use the same database, so you can switch between this fork and the official server:

```bash
docker compose up -d                                        # this fork (compose.yaml)
docker compose -f docker-compose.upstream.yaml pull         # official image: pull first
docker compose -f docker-compose.upstream.yaml up -d        # official server on the same data
```

- Keep both files in the **same folder**: docker names the data volume after the folder, so a
  compose file elsewhere starts on a new, empty database.
- The official image has to be **1.1.0 or newer**. An older one (for example a stale local copy of
  `latest` that was never pulled) does not know the database version and stops at startup.
- While the official server runs, this fork's extras rest (server-run schedule entries,
  notifications, the map tools).
- This works since the fork keeps its own database changes in a separate migration chain (see the
  release notes, 2026-11-01). Its first start converts an older database once; a fork build from
  before that change does not start on a converted database, so back up the data volume first.

Upstream changed the default web port from 80 to **8050** in 1.1.0-b8. If your robot was set up on
port 80, set `VACUULA_PORT=80` explicitly, or run the installer again for the new port.

[`build/pi/deploy.sh`](build/pi/deploy.sh) pulls the branch, builds the image, restarts it with
docker compose and keeps the last builds for a rollback:

```bash
./build/pi/deploy.sh                    # pull, build, restart
./build/pi/deploy.sh --list             # builds kept for rollback
./build/pi/deploy.sh --rollback <tag>   # run an earlier build again
```

Set `REPO_DIR` and `COMPOSE_DIR` at the top of the script (or when calling it) to your paths.

**One robot per address** (two households on one server): `VACUULA_ROBOT_PORTS` gives a robot a port
of its own, as `port=serial`, several separated by commas:

```yaml
      - VACUULA_PORT=80
      - VACUULA_ROBOT_PORTS=8081=GPC43118-…,8082=GPC47720-…
```

The app on such a port only sees and controls that robot: the robot list and its events are
filtered, other robots, the server log and the certificate answer *Not Found*. Each port is its own
site for the browser (settings, home screen app, notifications). Port 80 (`VACUULA_PORT`) stays the
full view, and the robots keep uploading their maps to it. It is a convenience, not access control:
whoever reaches port 80 still sees every robot, so limit that in the VPN or firewall.

## Versions
The settings page shows both versions, for example `Vacuula 1.1.0 · sb 1.0.0 (a7274e5)`:
- `1.1.0` is the upstream version this fork is built on. It stays upstream's, because the installer
  and mDNS compare it.
- `sb 1.0.0` is this fork's version, set in
  [`fork_version.py`](server/src/vacuula_server/fork_version.py). Raise the minor number for new
  features and the last one for fixes, and the major one when the fork moves to a new upstream
  minor or major release (an upstream patch like 1.1.0 → 1.1.1 is a minor step here). Tag the
  release `sb-<version>`.
- In brackets is the commit the image was built from. `deploy.sh` passes it in; without it (for
  example from source) it is left out.

## Release notes
What changed since October 25, tested on a D7 (Gen3, firmware 4.5.3-189) unless noted. Releases
(see *Versions*; the commit table marks where each one starts):
- *Not released yet* (since sb 1.4.0): zone points dragged with a finger or the mouse, arrows to
  nudge them, no zoom-in on iPhone when typing coordinates; a *What's new* sheet after updates; each
  zone of a queue gets its own track; a queue that waits after a robot error; floor type from the
  last 7 runs per cell; a new run after the robot stood idle; the spot hint; a question before a
  house clean away from the base; and switched-off no-go lines that the D7 really ignores.
- **sb 1.4.0** (2026-11-16): on upstream **1.1.1** (the release: the server stops cleanly on
  `docker stop`). Lidar for Gen3 (live, per run, a lidar map per map, new obstacles and closed
  doors), more zones per map (short form on the robot), a watchdog for robots that stop answering,
  faster pages and swiping through runs, colours by meaning, one text per problem code, floor type
  per robot, the fork's own texts in German, a zone deleted from the map can be taken out of a
  schedule entry, one robot per address (`VACUULA_ROBOT_PORTS`), problem spots without clutter,
  turning the map, and the map's sheet sized to its content. Also tested on firmware 4.6.0-72.
- **sb 1.3.0** (2026-11-11): on upstream **1.1.1** (beta 4: German and French, deleting and
  restoring D7 floor plans, PWA insets). Live position of Gen3 robots from their black box, the
  robot on the map outside runs, run tracks, problem spots, floor type, the away-from-base
  notification, fixes from the server log, the fork's own code simplified, and zones and lines
  saved explicitly.
- **sb 1.2.0** (2026-11-04): sheets over the whole app, *Saved* / *Not saved* messages, the map tab
  opening on a map with a chip to switch, guided exploring, drawing with a bar on top, and the
  schedule working with the robot offline.
- **sb 1.1.0** (2026-11-02): schedule as a week, Telegram messages, the byte budget for zones and
  lines, rounded coordinates, and the schedule on desktop.
- **sb 1.0.0** (2026-11-01): the fork's first numbered version, everything before.

### New features at a glance

**Not released yet (since sb 1.4.0)**
- **Switched-off no-go lines are really off (Gen3).** Until now a D7 obeyed a line you had
  switched off. The server now keeps such lines and doesn't send them; the app shows them as before
  and you can switch them back on (if there is room, else it says so). Tested on sb1: behind a
  switched-off line 100 % cleaned, with the line on 16 %.
- **Off the base:** a house clean started away from the base asks first; a held zone queue away
  from the base says to dock it first.
- **Zone queue waits** after an error such as *path blocked* instead of dropping the other zones.
- **Floor type** per cell from its last 7 runs, so an old wrong reading fades.
- **Spot:** a hint that the D7 cleans the area in front of it.

**Lidar (sb 1.4.0, Gen3)**
- **Live:** the robot's lidar scan on the map while it cleans, and on its own for a robot without a
  stored map. Tested on both D7s.
- **Per run:** the run's lidar picture (*Map* / *Lidar* in the run), zoom, pan and turn like the
  maps; older runs read afterwards from the black box.
- **Per map:** a lidar map over its runs (fixed, movable, free), and per run what changed: new
  obstacles and closed doors. The thresholds are still being tuned (many finds of 30-50 cm).

**Zones and connection (sb 1.4.0)**
- **More zones per map:** about 4 more on a full map, since the robot only keeps a short form.
  Names and colours are unchanged in the app.
- **Watchdog:** a robot that stops answering gets its connection closed and reconnects by itself.

**Live position (sb 1.3.0, Gen3)**
- **The robot moves on the map while it cleans,** as your mascot turned the way it faces, with its
  way as a line with arrows. A reload keeps the way. Tested on a D7 on 2026-11-11, also with a
  pause in the middle of a run.
- **When it does not clean:** on its dock, or faded with *Last here, 14:32* where it stopped
  (stuck, error, battery). If someone carried it away since, that is no longer right.
- **Each run:** its track as a line, the share it cleaned, its problem spots on the map, and the
  floor type from the brush load (hard floor, runner, high pile), with carpet areas offered as
  zones.
- **Notifications:** stuck for 2 minutes and moving again; idle away from its base after a run
  (sent home once, to see whether it docks).
- The server log says why the live position is not shown (not started at the dock, no map named,
  no position learnt for the map yet).

**From upstream 1.1.1 (beta 4, release since sb 1.4.0)**
- **German and French** in *Settings → Language*. The fork's own texts are in German too (since
  289adee), in French still English.
- D7 floor plans can be **deleted** on the map page and restored.
- Installed as an app (PWA): safe areas respected, the loading note as a small toast.

**Whole app**
- **Saved or not:** every change sent to the robot or the Pi (zones and lines, maps, schedule)
  shows a short *Saved*, or why not: the robot did not answer (the D7 dropping a save no longer
  goes unnoticed), refused it, is not connected, or the server could not be reached. When a
  schedule entry moves between robot and Pi and the old one can't be removed, it says so (both
  would run).
- **Sheets** (cleaning options, schedule form, run details, add feature, help) open over the whole
  app with the page behind dimmed. They are as tall as their content, only their content scrolls,
  and Save stays visible at the bottom. Close them by tapping outside or pulling the title down.

**Map**
- **Opens on a map:** the one picked last, else a switched-on one, with its name as a chip on top.
  The chip switches maps: switched-on maps first, the others folded away, the switch explained.
- **Exploring a new map** asks first (the robot vacuums the whole home on the way), says so while
  it runs, and asks for a name when the new map is in (Gen3; on Gen4 the map is still marked in
  the run history). With no map at all the tab starts with it. Not yet tried on a real exploration.
- **Drawing with a bar on top:** what is drawn, its points (n/10), the robot's memory, Cancel and
  Done. The map keeps its full height; name and colour come after Done.
- A map's zones and lines can only be changed once they have loaded; if loading fails, it says so
  with *Try again* (saving an empty or another map's list would replace them on the robot).
- **A change shows once the robot has it** (saving, switching on/off, deleting). If it fails, all
  stays as it was and the message says why; a drawing stays open to save again.
- **Rulers** along the top and left edge, in real distance (cm / m). A ruler button in the zoom
  column switches them on; while drawing they are always on.
- **Exact point positions:** tap a drawn point to type its X / Y in cm, see its distance to the
  previous point, or delete it. Points can be selected on touch screens too.
- **Tap a zone or line on the map** (or in the list) to open its details: on/off, clean the zone,
  edit, delete. The selection is highlighted on the map; an empty spot goes back to the list.
- **Tap an empty spot** to get *Add feature here*: pick the type and start drawing right there.
- **Add feature asks for the type first** (Cleaning Zone, No-Go Line; Gen4 also No-Go Zone), each
  explained. A No-Go Line can no longer turn into a zone by accident.
- **Help button (?)** next to the zoom buttons: moving around, selecting, drawing. A small bubble
  hints at tapping zones and lines until the first tap.
- Gen3: point coordinates are rounded to 4 decimals before saving, exactly as the robot stores
  them, so what the map shows is what the robot keeps.
- **D7 memory bar** under the feature list: how many of the 2044 bytes the robot can answer with
  are used, and room for about how many more short lines. Drawing stops at 10 points per feature
  or where the bytes run out; Save and the Add-feature choices are blocked, with the reason, when
  a feature would not fit (a long name counts too). So a map can no longer get too big for the
  robot by accident.

**Home page**
- **Mode and Cleaning framed together as *Next run*:** what is cleaned, and how.
- **One Cleaning button** for suction and navigation, opening one sheet with every option
  explained. Eco + Deep is shown as blocked, with the reason, instead of changing silently.
- **Map of the last cleaning** by default (*Settings → Home page* for the mascot).
- While cleaning, the state shows zone or map, mode and navigation.

**Schedule**
- **Week view:** a row per day on phones, a column per day on wide screens, each run a block as long
  as it takes, coloured by mode; Pi-run entries marked. Tap a block for its details: edit, pause,
  delete.
- **Next run** on top: when, where, how, and how long.
- **Run lengths** from your finished runs (per zone and for the whole map, recharging included),
  scaled by how fast each mode cleans.
- **Fallback pairs** (a robot entry next to a Pi entry) show as one block with its backup;
  **overlapping runs** are marked, and the edit sheet warns before saving.
- Days picked as seven chips; repeating robot events edited as one entry; Pi entries can be paused.
- Zone names come from the maps as they are now. Once all maps are loaded, a zone that is no
  longer on any of them shows as *unknown zone*. Editing and saving such an entry drops it (before,
  the picker hid it, it was saved again and the robot answered *wrong floor*).
- With the robot offline the page still shows the week and the Pi's entries, which can be edited;
  the robot's own schedule says it can't be read, with *Try again*.
- Mode and navigation explained under their fields; Save says what is still missing.
- **On desktop the week fits the window:** the three cards sit side by side above it. In windows
  1400 px and wider, a tapped entry's details and the edit form open in a column on the right.

**Statistics and runs**
- Area per minute, battery minutes per charge per week, a battery index against each run's mode,
  per-zone statistics, recharged runs measured by their stretches, and a battery card that marks a
  battery change.
- A run's map opens full screen.
- Battery card: *time to empty* in the right unit (the battery reports minutes; it read as
  seconds before, e.g. 7 h as "7 min"), hidden while charging, and labelled *idle* since it is
  read with the robot standing after the run.

**Server and database**
- **Switch between this fork and the official server on the same database.** The fork keeps its
  own database changes in a separate migration chain, so the official image (1.1.0 or newer) starts
  on a database the fork has used, and the fork starts again afterwards. Its first start converts an
  older database once. `build/docker/compose.yaml` (fork) and `docker-compose.upstream.yaml`
  (official) are ready for it, see *Running it*.

- **The fork has its own version:** the settings show `Vacuula 1.1.0 · sb 1.0.0 (commit)`, the
  startup log too, so you can see which build runs on the Pi.

**Telegram**
- **Messages to Telegram, per robot:** each robot gets its own bot and chat, so two households on
  one server only see their own. Errors, alerts, offline and back online by default; cleaning done
  and schedule messages can be added. Text only, no maps; the bot token stays on the server.
- Set up in *Settings → Telegram*: create a bot with @BotFather (`/newbot`), paste its token, send
  the bot `/start`, tap *Find my chat*, then *Send a test message*. The Pi needs to reach
  `api.telegram.org`.

**Connection**
- **One robot per address:** with `VACUULA_ROBOT_PORTS` each robot gets a port of its own on which
  the app sees only that robot, for a second household on the same server (see *Running it*).
- Fixed: the robot kept disconnecting after saving zones (messages split over several chunks).
- The log says why a connection ended; a successful state poll counts as a heartbeat.

### All commits
Every commit, newest first; *Upstream* rows come from Vacuula itself (release 1.1.0).

| Date | Commit | Area | Change |
|---|---|---|---|
| 2026-12-05 | [`32ce997`](https://github.com/Sb-futuretech/vacuula/commit/32ce997) | Map | Switched-off gen3 no-go lines stay on the server and never reach the robot (it obeyed them anyway); not counted in the byte budget; based on upstream PR #133 |
| 2026-11-23 | [`3005155`](https://github.com/Sb-futuretech/vacuula/commit/3005155) | Home | Ask before a house clean away from the base; a held queue away from the base says to dock first |
| 2026-11-22 | [`f284d45`](https://github.com/Sb-futuretech/vacuula/commit/f284d45) | Home | Spot: hint that the D7 cleans the area in front of it |
| 2026-11-22 | [`c75dedf`](https://github.com/Sb-futuretech/vacuula/commit/c75dedf) | Runs | Live track: a new start after the robot stood idle is a new run |
| 2026-11-22 | [`9dda168`](https://github.com/Sb-futuretech/vacuula/commit/9dda168) | Runs | Floor type: each cell keeps its last 7 runs' votes, so old mistakes fade |
| 2026-11-22 | [`db649b8`](https://github.com/Sb-futuretech/vacuula/commit/db649b8) | Cleaning | Zone queue waits after a robot error instead of dropping the list |
| 2026-11-18 | [`e668a87`](https://github.com/Sb-futuretech/vacuula/commit/e668a87) | Runs | Each zone of a zone queue gets its own track (the next zone starts before the live reader stopped: both went into the second run) |
| 2026-11-18 | [`5c6a158`](https://github.com/Sb-futuretech/vacuula/commit/5c6a158) | App | What's new: the point-drag entry is not a release of its own |
| 2026-11-18 | [`4ed164d`](https://github.com/Sb-futuretech/vacuula/commit/4ed164d) | App | A *What's new* sheet after an update, and in the settings |
| 2026-11-18 | [`5fdadd9`](https://github.com/Sb-futuretech/vacuula/commit/5fdadd9) | Map | Drag the selected zone point by finger or mouse, arrows to nudge it, 16 px coordinate fields (no iPhone zoom), point box fits short screens |
| 2026-11-16 | [`sb-1.4.0`](https://github.com/Sb-futuretech/vacuula/tree/sb-1.4.0) | Release | **sb 1.4.0** |
| 2026-11-16 | [`59b98db`](https://github.com/Sb-futuretech/vacuula/commit/59b98db) | Map | Start a zone by its short id only once the robot has it (a Pi schedule had started sb1's zones with made-up ids: *zone on wrong floor*) |
| 2026-11-16 | [`6928255`](https://github.com/Sb-futuretech/vacuula/commit/6928255) | Docs | Release notes: upstream 1.1.1 merged |
| 2026-11-15 | [`ad2da87`](https://github.com/Sb-futuretech/vacuula/commit/ad2da87) | App | One text per Gen3 problem code (en, de) |
| 2026-11-15 | [`b457a48`](https://github.com/Sb-futuretech/vacuula/commit/b457a48) | Server | Close the connection of a Gen3 robot that stopped answering, so it connects again |
| 2026-11-15 | [`2bfa09c`](https://github.com/Sb-futuretech/vacuula/commit/2bfa09c) | Map | Zones: the robot keeps a short form (short id, no name or colour, 3 decimals), the server the real ids, names and colours; saves over the limit refused |
| 2026-11-15 | [`1630ca0`](https://github.com/Sb-futuretech/vacuula/commit/1630ca0) | Map | Map list: no-go lines and no-go zones under the zone they lie in |
| 2026-11-15 | [`b777e4c`](https://github.com/Sb-futuretech/vacuula/commit/b777e4c) | Runs | Floor type thresholds relative to each robot's own hard floor load |
| 2026-11-15 | [`2bd5f71`](https://github.com/Sb-futuretech/vacuula/commit/2bd5f71) | Lidar | Lidar view: an answer without its picture is ignored instead of crashing |
| 2026-11-15 | [`f3399fc`](https://github.com/Sb-futuretech/vacuula/commit/f3399fc) | Map | Colours by meaning: cleaned violet, missed red, bumps light blue, movable yellow |
| 2026-11-15 | [`1974a6e`](https://github.com/Sb-futuretech/vacuula/commit/1974a6e) | Home | Remove the temporary timing of the home page's past runs |
| 2026-11-15 | [`0afd395`](https://github.com/Sb-futuretech/vacuula/commit/0afd395) | Home | Run offsets from the server (and a temporary timing, removed again) |
| 2026-11-15 | [`cf24d73`](https://github.com/Sb-futuretech/vacuula/commit/cf24d73) | Home | Swiping through the last runs shows them at once |
| 2026-11-15 | [`d43cc0a`](https://github.com/Sb-futuretech/vacuula/commit/d43cc0a) | Server | Faster pages: shared robot reads, zones in parallel, gzip for the web app |
| 2026-11-15 | [`58bde5c`](https://github.com/Sb-futuretech/vacuula/commit/58bde5c) | Map | Coverage heatmap from the server: each run worked out once and kept |
| 2026-11-15 | [`88b9a02`](https://github.com/Sb-futuretech/vacuula/commit/88b9a02) | Map | Coverage heatmap: runs fetched six at a time |
| 2026-11-15 | [`2da765e`](https://github.com/Sb-futuretech/vacuula/commit/2da765e) | Lidar | Changes: a door found by its place, not its shape |
| 2026-11-14 | [`8a4a150`](https://github.com/Sb-futuretech/vacuula/commit/8a4a150) | Lidar | Changes: plain ints, so they go into JSON |
| 2026-11-14 | [`3abecd4`](https://github.com/Sb-futuretech/vacuula/commit/3abecd4) | Lidar | What changed in a run: new obstacles and closed doors |
| 2026-11-14 | [`1842535`](https://github.com/Sb-futuretech/vacuula/commit/1842535) | Lidar | A map's lidar map over its runs: fixed, movable, free |
| 2026-11-14 | [`7933591`](https://github.com/Sb-futuretech/vacuula/commit/7933591) | Lidar | Lidar view: zoom, pan and turn like the maps, full screen in the run |
| 2026-11-14 | [`cc91553`](https://github.com/Sb-futuretech/vacuula/commit/cc91553) | Lidar | Backfill: runs read afterwards from the robot's black box |
| 2026-11-14 | [`9428fc6`](https://github.com/Sb-futuretech/vacuula/commit/9428fc6) | Lidar | Each run's lidar grid kept and shown in the run |
| 2026-11-14 | [`1aab80a`](https://github.com/Sb-futuretech/vacuula/commit/1aab80a) | Home | Calm while cleaning: no spinner, no position text |
| 2026-11-14 | [`5479fc4`](https://github.com/Sb-futuretech/vacuula/commit/5479fc4) | App | A crashed page shows its error instead of a black app, and logs it on the server |
| 2026-11-14 | [`600e1a6`](https://github.com/Sb-futuretech/vacuula/commit/600e1a6) | Server | Live position: log how many lidar turns a run had |
| 2026-11-14 | [`a613eda`](https://github.com/Sb-futuretech/vacuula/commit/a613eda) | Lidar | Live lidar: what the robot sees, on the map and on its own |
| 2026-11-14 | [`1d20dd6`](https://github.com/Sb-futuretech/vacuula/commit/1d20dd6) | Upstream | release:1.1.1 |
| 2026-11-14 | [`ec6d0a4`](https://github.com/Sb-futuretech/vacuula/commit/ec6d0a4) | Upstream | Docker shutdown (1.1.1-b6) |
| 2026-11-10 | [`b1e81d3`](https://github.com/Sb-futuretech/vacuula/commit/b1e81d3) | Upstream | README and shutdown (1.1.1-b5) |
| 2026-11-16 | [`44b7c0a`](https://github.com/Sb-futuretech/vacuula/commit/44b7c0a) | Upstream | Upstream 1.1.1 merged: the server stops cleanly on SIGTERM (`exec` in the Dockerfile), so `docker stop` and deploys no longer wait 10 s and kill it |
| 2026-11-04 | [`d531f9e`](https://github.com/Sb-futuretech/vacuula/commit/d531f9e) | Map | Save zones and lines explicitly instead of from an effect |
| 2026-11-14 | [`72b50e2`](https://github.com/Sb-futuretech/vacuula/commit/72b50e2) | Map | The map's sheet is as tall as its content (at most 88 %), slides closed; zone buttons no longer cut off on phones |
| 2026-11-14 | [`fabe513`](https://github.com/Sb-futuretech/vacuula/commit/fabe513) | Map | Turn the map: two-finger twist, trackpad, buttons and `[` / `]`, kept per map |
| 2026-11-14 | [`14131b9`](https://github.com/Sb-futuretech/vacuula/commit/14131b9) | Map | Bumps as a haze, problem symbols grouped by zoom, filter chips, steadier pinch zoom |
| 2026-11-13 | [`a48f52c`](https://github.com/Sb-futuretech/vacuula/commit/a48f52c) | Server | One robot per extra port (`VACUULA_ROBOT_PORTS`): the app there sees and controls only that robot |
| 2026-11-12 | [`f517ec2`](https://github.com/Sb-futuretech/vacuula/commit/f517ec2) | Schedule | A zone deleted from the map can be taken out of a Pi entry (it was hidden and saved again) |
| 2026-11-11 | [`289adee`](https://github.com/Sb-futuretech/vacuula/commit/289adee) | App | German for the fork's own texts (303): statistics, map, schedule, notifications, Telegram, drive |
| 2026-11-11 | [`sb-1.3.0`](https://github.com/Sb-futuretech/vacuula/tree/sb-1.3.0) | Release | **sb 1.3.0** |
| 2026-11-11 | [`cf4419c`](https://github.com/Sb-futuretech/vacuula/commit/cf4419c) | Map | The robot mascot turns the way the robot faces |
| 2026-11-11 | [`8b34b66`](https://github.com/Sb-futuretech/vacuula/commit/8b34b66) | Map | The robot drawn as the mascot (live, on its dock, last seen) |
| 2026-11-11 | [`0a04a57`](https://github.com/Sb-futuretech/vacuula/commit/0a04a57) | Map, Server | Robot on the map while it does not clean: on its dock, or faded where it was last seen |
| 2026-11-11 | [`2f2b79a`](https://github.com/Sb-futuretech/vacuula/commit/2f2b79a) | Live position | The map id also from the robot's state |
| 2026-11-11 | [`62fe342`](https://github.com/Sb-futuretech/vacuula/commit/62fe342) | Live position | Log once why it is not shown |
| 2026-11-11 | [`5c9f11a`](https://github.com/Sb-futuretech/vacuula/commit/5c9f11a) | Live position | A run that goes on after a pause or error keeps its session |
| 2026-11-10 | [`e98c5d9`](https://github.com/Sb-futuretech/vacuula/commit/e98c5d9) | Upstream | Upstream 1.1.1-b4 merged: German and French, delete and restore D7 floor plans, PWA |
| 2026-11-10 | [`e776b1a`](https://github.com/Sb-futuretech/vacuula/commit/e776b1a) | Live position | Origins learnt at the old scale don't enter the median |
| 2026-11-10 | [`e2e8185`](https://github.com/Sb-futuretech/vacuula/commit/e2e8185) | Live position | Right scale, origin from the run map's start and end marks |
| 2026-11-09 | [`7cf5647`](https://github.com/Sb-futuretech/vacuula/commit/7cf5647) | Live position | A moved dock restarts the map's origin |
| 2026-11-08 | [`2702ca5`](https://github.com/Sb-futuretech/vacuula/commit/2702ca5) | Live position | The map's origin is the median of the last runs |
| 2026-11-08 | [`91e1d5d`](https://github.com/Sb-futuretech/vacuula/commit/91e1d5d) | Floor type | Classify each brush sample by the median load around it |
| 2026-11-08 | [`092de2a`](https://github.com/Sb-futuretech/vacuula/commit/092de2a) | Floor type | Carpet rectangle without single spots sticking out of its edges |
| 2026-11-08 | [`1b122e9`](https://github.com/Sb-futuretech/vacuula/commit/1b122e9) | Live position | Drop the positions of leaving the dock |
| 2026-11-08 | [`673b21e`](https://github.com/Sb-futuretech/vacuula/commit/673b21e) | Live position | Problems and floor type placed with the run's own origin |
| 2026-11-08 | [`304685b`](https://github.com/Sb-futuretech/vacuula/commit/304685b) | Floor type | Samples where the brush acts, gaps between lanes filled |
| 2026-11-08 | [`f1e1e97`](https://github.com/Sb-futuretech/vacuula/commit/f1e1e97) | Floor type | Floor type from the brush load: carpet map and carpet zones to add |
| 2026-11-08 | [`6145485`](https://github.com/Sb-futuretech/vacuula/commit/6145485) | Map | Coverage heatmap counts what runs cleaned by their black box track |
| 2026-11-08 | [`36bc469`](https://github.com/Sb-futuretech/vacuula/commit/36bc469) | Map, Server | Problem spots from the black box: bumps, tilts, lost position, stuck, failed docking |
| 2026-11-08 | [`88f4915`](https://github.com/Sb-futuretech/vacuula/commit/88f4915) | Runs | The cleaned area from the black box track (brush width) replaces the RunMap's |
| 2026-11-08 | [`3911700`](https://github.com/Sb-futuretech/vacuula/commit/3911700) | Runs, Home | Cleaned share of each run; live coordinates on the home page |
| 2026-11-08 | [`4834a79`](https://github.com/Sb-futuretech/vacuula/commit/4834a79) | Live position | Ask the robot every 2 s (below inetd's limit) |
| 2026-11-08 | [`cda4e63`](https://github.com/Sb-futuretech/vacuula/commit/cda4e63) | Live position | Running track survives a reload, arrows show the direction |
| 2026-11-08 | [`3a02dfe`](https://github.com/Sb-futuretech/vacuula/commit/3a02dfe) | Runs | Track of each run from its black box, drawn as a line |
| 2026-11-08 | [`490bab7`](https://github.com/Sb-futuretech/vacuula/commit/490bab7) | Home | The last run's track as a fine line over its covered area |
| 2026-11-08 | [`c176741`](https://github.com/Sb-futuretech/vacuula/commit/c176741) | Live position | Live position of Gen3 robots on the map, from their black box |
| 2026-11-05 | [`872c49d`](https://github.com/Sb-futuretech/vacuula/commit/872c49d) | Notifications | Send the robot home once when it stopped away from its base (test) |
| 2026-11-05 | [`0466c11`](https://github.com/Sb-futuretech/vacuula/commit/0466c11) | Server | Fixes from the server log: back online after a restart, commands end with their connection, away-from-base notification |
| 2026-11-04 | [`d531f9e`](https://github.com/Sb-futuretech/vacuula/commit/d531f9e) | Map | Save zones and lines explicitly instead of from an effect |
| 2026-11-04 | [`0fd081b`](https://github.com/Sb-futuretech/vacuula/commit/0fd081b) | App, Server | Simplify the fork's own code: shared helpers instead of copies, less wasted work |
| 2026-11-04 | [`sb-1.2.0`](https://github.com/Sb-futuretech/vacuula/tree/sb-1.2.0) | Release | **sb 1.2.0** |
| 2026-11-04 | [`80f07fb`](https://github.com/Sb-futuretech/vacuula/commit/80f07fb) | App, Map, Schedule | Map switch and failed loads can't overwrite zones; schedule works with the robot offline |
| 2026-11-04 | [`b8c02e4`](https://github.com/Sb-futuretech/vacuula/commit/b8c02e4) | App, Map | Review fixes: saves after a failed load, exploring state, focus, two-step messages |
| 2026-11-03 | [`6c89241`](https://github.com/Sb-futuretech/vacuula/commit/6c89241) | App, Map | Review fixes: toast styles, exploring refetch loop, stale map loads, sheet keys and focus |
| 2026-11-03 | [`6e2a9f4`](https://github.com/Sb-futuretech/vacuula/commit/6e2a9f4) | App, Map | Say whether a change was saved, and draw with a bar instead of a folded sheet |
| 2026-11-03 | [`934a2fd`](https://github.com/Sb-futuretech/vacuula/commit/934a2fd) | Map | Map tab opens on a map, with a chip to switch maps and a guided exploration |
| 2026-11-03 | [`577ecf5`](https://github.com/Sb-futuretech/vacuula/commit/577ecf5) | App | Sheets over the whole app, as tall as their content, with a fixed footer |
| 2026-11-02 | [`sb-1.1.0`](https://github.com/Sb-futuretech/vacuula/tree/sb-1.1.0) | Release | **sb 1.1.0** |
| 2026-11-02 | [`d4adedc`](https://github.com/Sb-futuretech/vacuula/commit/d4adedc) | Map | Gen3 byte budget for zones and lines, instead of guessing at counts |
| 2026-11-02 | [`b920769`](https://github.com/Sb-futuretech/vacuula/commit/b920769) | Schedule | Schedule on desktop: week fits the window, details and form in a right column |
| 2026-11-02 | [`9e571b3`](https://github.com/Sb-futuretech/vacuula/commit/9e571b3) | Map | Round gen3 boundary coordinates to 4 decimals before saving |
| 2026-11-01 | [`ce8d03e`](https://github.com/Sb-futuretech/vacuula/commit/ce8d03e) | Telegram | Telegram messages per robot: own bot and chat, chosen notifications, set up in the app |
| 2026-11-01 | [`bbdecca`](https://github.com/Sb-futuretech/vacuula/commit/bbdecca) | Schedule | Schedule as a week: next run, run lengths from the stored runs, fallback pairs and overlaps |
| 2026-11-01 | [`sb-1.0.0`](https://github.com/Sb-futuretech/vacuula/tree/sb-1.0.0) | Release | **sb 1.0.0** |
| 2026-11-01 | [`ff2cdd6`](https://github.com/Sb-futuretech/vacuula/commit/ff2cdd6) | Server | Fork version: 'Vacuula 1.1.0 · sb 1.0.0 (commit)' in the settings and the startup log |
| 2026-11-01 | [`e0d19e8`](https://github.com/Sb-futuretech/vacuula/commit/e0d19e8) | Statistics | Battery time to empty is minutes, hide 65535, say it is measured idle |
| 2026-11-01 | [`35770e6`](https://github.com/Sb-futuretech/vacuula/commit/35770e6) | Server | This fork as compose.yaml, upstream's file kept as docker-compose.upstream.yaml |
| 2026-11-01 | [`3056659`](https://github.com/Sb-futuretech/vacuula/commit/3056659) | Database | Keep the fork's migrations in their own chain so upstream can start too |
| 2026-11-01 | [`f415048`](https://github.com/Sb-futuretech/vacuula/commit/f415048) | Home | Thicker, stronger frame around the Next run group |
| 2026-11-01 | [`a4ecc97`](https://github.com/Sb-futuretech/vacuula/commit/a4ecc97) | Home | Frame Mode and Cleaning together as "Next run" |
| 2026-11-01 | [`a42d39c`](https://github.com/Sb-futuretech/vacuula/commit/a42d39c) | Map | Tapping an empty spot offers "add feature here" |
| 2026-11-01 | [`2d2a875`](https://github.com/Sb-futuretech/vacuula/commit/2d2a875) | Map | Tap bubble says "to see its details" |
| 2026-11-01 | [`8298fcf`](https://github.com/Sb-futuretech/vacuula/commit/8298fcf) | Map | Open a map with the feature sheet folded (phone) |
| 2026-11-01 | [`cbea39a`](https://github.com/Sb-futuretech/vacuula/commit/cbea39a) | Map | "tap a zone or line" bubble at the help button, touch icon in the help |
| 2026-11-01 | [`db5f6b3`](https://github.com/Sb-futuretech/vacuula/commit/db5f6b3) | Map | One selection for map taps and the list; rulers toggle, help always |
| 2026-11-01 | [`d0495f9`](https://github.com/Sb-futuretech/vacuula/commit/d0495f9) | Map | Tap a zone or line on the map to edit it |
| 2026-11-01 | [`9a2e6af`](https://github.com/Sb-futuretech/vacuula/commit/9a2e6af) | Connection | Read the robot's command connection as proper HTTP chunks |
| 2026-10-31 | [`4200bfa`](https://github.com/Sb-futuretech/vacuula/commit/4200bfa) | Map | Rulers and an editable position for drawn points |
| 2026-10-31 | [`5ec25b4`](https://github.com/Sb-futuretech/vacuula/commit/5ec25b4) | Map | Pick the feature type before drawing (Add-feature chooser) |
| 2026-10-31 | [`f6972f0`](https://github.com/Sb-futuretech/vacuula/commit/f6972f0) | Map | A "?" (in edit mode) below the zoom controls explains how to draw |
| 2026-10-31 | [`7c1cda8`](https://github.com/Sb-futuretech/vacuula/commit/7c1cda8) | Home | One Cleaning button + combined suction/navigation sheet (gen3) |
| 2026-10-31 | [`4dd802f`](https://github.com/Sb-futuretech/vacuula/commit/4dd802f) | Schedule | Explain the cleaning mode and navigation options |
| 2026-10-31 | [`bb3f111`](https://github.com/Sb-futuretech/vacuula/commit/bb3f111) | Home | Default the home page to the last cleaning's map |
| 2026-10-31 | [`3e91588`](https://github.com/Sb-futuretech/vacuula/commit/3e91588) | Schedule | Explain why Save is disabled, and hint the time format |
| 2026-10-28 | [`b979106`](https://github.com/Sb-futuretech/vacuula/commit/b979106) | Statistics | Battery card from the robot's own figures, detect a new battery |
| 2026-10-28 | [`f96a22e`](https://github.com/Sb-futuretech/vacuula/commit/f96a22e) | Statistics | Measure battery use of recharged runs by their stretches |
| 2026-10-28 | [`619c7ec`](https://github.com/Sb-futuretech/vacuula/commit/619c7ec) | Runs | Open a run's map full screen |
| 2026-10-28 | [`9724f0c`](https://github.com/Sb-futuretech/vacuula/commit/9724f0c) | Statistics | Show runs per week that could not be measured (recharged) |
| 2026-10-27 | [`b8b0f8e`](https://github.com/Sb-futuretech/vacuula/commit/b8b0f8e) | Statistics | Battery over time as an index against each run's own mode |
| 2026-10-27 | [`afcf1fc`](https://github.com/Sb-futuretech/vacuula/commit/afcf1fc) | Statistics | Battery minutes per charge per week, and per-zone statistics |
| 2026-10-27 | [`cee1e30`](https://github.com/Sb-futuretech/vacuula/commit/cee1e30) | Statistics | Area per minute of cleaning, overall and per mode + navigation |
| 2026-10-27 | [`3d56c1b`](https://github.com/Sb-futuretech/vacuula/commit/3d56c1b) | Schedule | Stop converting robot schedule times, only log the robot's clock |
| 2026-10-27 | [`f20ab9a`](https://github.com/Sb-futuretech/vacuula/commit/f20ab9a) | Server | Log why a robot's command connection ends and when it is missing |
| 2026-10-27 | [`2da517d`](https://github.com/Sb-futuretech/vacuula/commit/2da517d) | Schedule | Learn a robot's own fixed clock offset from its scheduled runs |
| 2026-10-26 | [`8699b4b`](https://github.com/Sb-futuretech/vacuula/commit/8699b4b) | Schedule | Edit entries in place, group repeating robot events, pause Pi entries |
| 2026-10-26 | [`358685d`](https://github.com/Sb-futuretech/vacuula/commit/358685d) | Server | Count a successful gen3 state poll as heartbeat (no more N/A while cleaning) |
| 2026-10-26 | [`2884c15`](https://github.com/Sb-futuretech/vacuula/commit/2884c15) | Home | Show zone/map, mode and navigation of the running clean next to the state (gen3) |
| 2026-10-25 | [`d96e3ca`](https://github.com/Sb-futuretech/vacuula/commit/d96e3ca) | Upstream | Links + how to update |
| 2026-10-25 | [`d5573ba`](https://github.com/Sb-futuretech/vacuula/commit/d5573ba) | Upstream | Docker compose fix |
| 2026-10-25 | [`dadf239`](https://github.com/Sb-futuretech/vacuula/commit/dadf239) | Upstream | Update configs release:1.1.0 |

### Known issues
- **After the database conversion (2026-11-01), a fork build from before it does not start**: it
  tries to create the fork's tables again. Back up the data volume before deploying, and don't roll
  back past that build without restoring the backup.
- **Too many zones and lines per map make the D7 drop its connection after every save** (4.6.0:
  stop answering). There is no error reply. The limit is the size of the robot's reply, not a
  number of points (see *What we learned about the D7*). Since sb 1.1.0 the app keeps new edits
  within it, and since sb 1.4.0 the server refuses a save over it; a map made too big elsewhere
  (another app, an older build) still has to be fixed by deleting a point or feature.
- **Zones keep their uuid on the robot until their map's next save** (sb 1.4.0 short form). That is
  fine: starts and schedules use the short id only once the robot has it.
- **The map scale is not verified.** Gen3 maps carry no resolution; the app assumes 40 mm per map
  cell. A door measured on one D7 suggests the rulers read short, so check them against a known
  distance before relying on them.
- Narrow no-go "corridors" (e.g. around a ramp) can make the area behind them unreachable: the
  robot keeps a margin to no-go lines like to walls.

## License
Same as upstream: [AGPL-3.0](LICENSE). All credit for Vacuula itself goes to Philip and the upstream
contributors.
