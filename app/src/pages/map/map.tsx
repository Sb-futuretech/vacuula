import { useRef, useEffect, useState, useCallback, useMemo, type CSSProperties } from 'react'
import styles from './map.module.scss'
import Drawer from '../../components/drawer/drawer'

import Input from '../../components/input/input'
import { FaChevronDown } from 'react-icons/fa'
import { showToast, withFeedback } from '../../components/toast/toast'
import Button from '../../components/button/button'
import { GEN3_COMMANDS } from '../../http/gen3'
import { Http } from '../../http'
import { Neato, RobotType, type Robot } from '../../types'
import type { MapFloor, MapLidar, Problem } from '../../http'

import MapCanvas, { type MapMode } from './MapCanvas'
import { RULER_PX } from './MapRulers'
import { GEN4_COMMANDS } from '../../http/gen4'
import { useRobot } from '../../context/useRobot'
import { usePersistentMaps } from '../../loaders/resources'
import type { Floorplan } from '../../types/neato/gen4'
import { v4 as uuidv4 } from 'uuid';
import { useTranslation } from 'react-i18next'
import i18n from '../../i18n'
import { useGetPromotedFloorplan } from '../../utils/floormaps'
import type { NoGoLine, Point, UseState, Zone } from '../../components/map/types'
import { drawZones, drawNoGoLines, drawBase, drawCrosshair, drawInProgressPolyline, drawHeatmap, drawLiveRobot, drawRestRobot, drawLidarPoints, MEANING, type RobotImage, drawProblems, drawFloorType, FLOOR_COLORS, HEATMAP_ALPHAS, PROBLEM_ICONS, onDockImageReady } from '../../components/map/drawingFunctions'
import { useApp } from '../../context/useApp'
import { useLiveScan } from '../../context/liveScan'
import { lidarImage } from '../../components/map/lidarImage'
import { COLORS } from '../../components/map/constants'
import type { LivePosition } from '../../context/AppContext'
import { useMascot } from '../../mascot'
import { useCoverageHeatmap } from '../../components/map/heatmap'
import { calcRelevancy, pointInPolygon, polygonArea, upsertPreserveOrder } from '../../components/map/utils'
import { GEN3_MAX_POINTS_PER_BOUNDARY, GEN3_POINT_BYTES, GEN3_REPLY_LIMIT, gen3FeatureBytes, gen3ReplyBytes, roundPoint } from '../../components/map/gen3Budget'
import { normalizeHex, pickUnusedPreset, withAlpha } from '../../components/map/color'
import ColorPicker from '../../components/colorPicker/ColorPicker'
import { isDocked } from '../../components/topbar/robotInfo'
import { useIsDesktop } from '../../utils/useIsDesktop'
import { fetchGen3MapBoundaries, setCachedGen3Boundaries } from '../../loaders/gen3Boundaries'
import { getGen3CleaningMode, getGen3NavigationMode, getGen4CleaningMode, getGen4NavigationMode } from '../../utils/modes'


// gen3 robot actions of an exploration (exploring, paused, getting map ids, uploading the map)
// a live position older than this (seconds) is not drawn: the clean has ended or the link is gone
const LIVE_FRESH_S = 60
// a lidar turn older than this (s) is not drawn: the robot stopped or the connection is gone
const LIVE_SCAN_FRESH_S = 5
// docked: its last position is where it stands if that is this close to the dock symbol (cells); else
// it was carried home after its last run and stands on the dock symbol
const DOCK_NEAR_CELLS = 10

// "14:32" today, else "10.11. 14:32" (in the browser's language)
function seenTime(t: number): string {
    const d = new Date(t * 1000)
    const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    return d.toDateString() === new Date().toDateString()
        ? time : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'numeric' })} ${time}`
}

const EXPLORE_ACTIONS = [Neato.Gen3.RobotAction.EXPLORING_MAP, Neato.Gen3.RobotAction.SUSPENDED_EXPLORATION,
    Neato.Gen3.RobotAction.ACQUIRING_PERSISTENT_MAP_IDS, Neato.Gen3.RobotAction.CREATING_UPLOADING_MAP]
// serial -> map ids when an exploration was first seen; kept outside the page so leaving the map tab
// during an exploration still finds the new map afterwards
const mapsBeforeExplore = new Map<string, string[]>()

export default () => {
    const { t } = useTranslation()
    const [boundaries, setBoundaries] = useState<(NoGoLine | Zone)[]>([])
    const [drawerOpen, setDrawerOpen] = useState(true)

    const [editForm, setEditForm] = useState({
        name: '',
        color: '',
        zoneType: BoundaryTypes.NOGO_LINE
    });

    const [mapEditform, setMapEditForm] = useState({
        name: '',
        enabled: true
    })

    const [currentLinePoints, setCurrentLinePoints] = useState<Point[]>([])
    // point picked with the mouse for arrow keys / delete; null = the last point
    const [selectedPoint, setSelectedPoint] = useState<number | null>(null)
    const [closedAsPolygon, setClosedAsPolygon] = useState(false)
    // feature type picked up front for a NEW feature (the Add-feature chooser): presets the zone
    // type and, via allowClose below, decides whether drawing can be closed into a polygon
    const [featureChooserOpen, setFeatureChooserOpen] = useState(false)
    const [pendingKind, setPendingKind] = useState<BoundaryTypes>(BoundaryTypes.NOGO_LINE)
    // spot picked with "add feature here": once a type is chosen the map is centred on it (crosshair)
    const [pendingCenter, setPendingCenter] = useState<Point | null>(null)
    const [centerOn, setCenterOn] = useState<Point | null>(null)
    const [persistentMap, setPersistentMap] = useState<string>()
    const firstLoad = useRef(true);

    const [mode, setMode] = useState<MapMode>('boundaries')
    useEffect(() => setSelectedPoint(null), [mode])
    const [returnFromEditMode, SetReturnFromEditMode] = useState<'boundaries' | 'boundary-info'>('boundaries')
    const [activeBoundaryId, setActiveBoundaryId] = useState<string | undefined>(undefined);

    const { robot } = useRobot()
    const { livePosition } = useApp()
    const liveScan = useLiveScan()
    const [lastSeen, setLastSeen] = useState<LivePosition | null>(null)
    // the robot on the map is drawn as the mascot chosen in the settings
    const { mascot } = useMascot()
    const [mascotImg, setMascotImg] = useState<RobotImage>()
    useEffect(() => {
        const img = new Image()
        img.onload = () => setMascotImg({ img, turns: mascot.id === 'robot' })
        img.src = mascot.src
    }, [mascot.src, mascot.id])
    // loadedMapId: the map the shown list belongs to; until the shown map's load has succeeded nothing can
    // be edited or saved (a save would replace everything on the robot with an empty or another map's list)
    const [loadedMapId, setLoadedMapId] = useState<string>()
    const [boundariesFailed, setBoundariesFailed] = useState(false)
    const canEdit = !!persistentMap && loadedMapId === persistentMap

    const { data: persistentMaps, error: mapsError, refresh: updatePersistentMaps } = usePersistentMaps()
    const getPromotedFloorplan = useGetPromotedFloorplan()

    // the map shown: picked with the chip on top; the tab opens on the last one picked, else an active one
    const [switcherOpen, setSwitcherOpen] = useState(false)
    const currentMap = persistentMaps?.find(m => m.id === persistentMap)
    const floorplan = currentMap as Floorplan | undefined // gen4 fields of the shown map
    const isActive = (m: NonNullable<typeof persistentMaps>[number]) => 'enabled' in m ? m.enabled : !!m.promoted
    const offMaps = persistentMaps?.filter(m => !isActive(m)) ?? []
    const lastMapKey = `map.last.${robot.serial}`
    const chooseMap = (id: string) => {
        setPersistentMap(id)
        setSwitcherOpen(false)
        try { localStorage.setItem(lastMapKey, id) } catch { /* private mode: just not remembered */ }
    }
    useEffect(() => {
        if (!persistentMaps?.length || currentMap) return
        let last: string | null = null
        try { last = localStorage.getItem(lastMapKey) } catch { /* private mode */ }
        setPersistentMap((persistentMaps.find(m => m.id === last) ?? persistentMaps.find(isActive) ?? persistentMaps[0]).id)
    }, [persistentMaps])

    // exploring a new map: confirm first (the robot vacuums the whole home on the way); when it is done,
    // the new map is fetched, shown, and asks for a name
    const [exploreConfirmOpen, setExploreConfirmOpen] = useState(false)
    // gen3 only, by the robot's action while it is not idle (the action means nothing when idle, and the
    // state is PAUSED or ERROR while an exploration pauses or sticks); a gen4 explores with a normal
    // cleaning, and its map is marked in the run history
    const exploring = robot.type === RobotType.NeatoGen3 && robot.state !== Neato.Gen3.RobotState.IDLE
        && EXPLORE_ACTIONS.includes(robot.action)
    const [newMapId, setNewMapId] = useState<string>()
    const [newMapName, setNewMapName] = useState('')
    useEffect(() => {
        if (exploring && persistentMaps && !mapsBeforeExplore.has(robot.serial)) mapsBeforeExplore.set(robot.serial, persistentMaps.map(m => m.id))
    }, [exploring, persistentMaps, robot.serial])
    useEffect(() => {
        if (exploring || !mapsBeforeExplore.has(robot.serial)) return
        // done: look for the new map every 15 s (the robot may upload it only after docking) until it is
        // found; none after 5 min (cancelled, failed): forget the snapshot
        const serial = robot.serial
        const look = () => { if (mapsBeforeExplore.has(serial)) updatePersistentMaps().catch(() => { /* next round */ }) }
        look()
        const poll = setInterval(look, 15_000)
        const giveUp = setTimeout(() => mapsBeforeExplore.delete(serial), 5 * 60_000)
        return () => { clearInterval(poll); clearTimeout(giveUp) }
    }, [exploring, robot.serial])
    useEffect(() => {
        const before = mapsBeforeExplore.get(robot.serial)
        const fresh = !exploring && before && persistentMaps?.find(m => !before.includes(m.id))
        if (!fresh || mode === 'boundary-edit' || mode === 'map-edit') return // after the drawing / edit
        mapsBeforeExplore.delete(robot.serial)
        chooseMap(fresh.id)
        setNewMapId(fresh.id)
        setNewMapName('')
    }, [persistentMaps, exploring, robot.serial, mode])
    const startExplore = () => {
        setExploreConfirmOpen(false)
        setSwitcherOpen(false)
        withFeedback<unknown>(robot.type === RobotType.NeatoGen4
            ? GEN4_COMMANDS.startCleaning(robot.serial, getGen4CleaningMode(), getGen4NavigationMode())
            : GEN3_COMMANDS.startPersistentMapExploration(robot.serial), 'common.started', 'common.notStarted')
    }

    // TODO: the dock marker should be moved to the usemap thing 
    const [dockReady, setDockReady] = useState(false)
    useEffect(() => {
        onDockImageReady(() => setDockReady(true))
        updatePersistentMaps(); // get maps when this page is opened
    }, [])

    useEffect(() => {
        if (!persistentMaps) return;
        if (!firstLoad.current) return;
        firstLoad.current = false;

        if (robot.type === RobotType.NeatoGen4) getPromotedFloorplan().then((promoted) => promoted && setPersistentMap(promoted.id))
        else {
            const enabledMaps = (persistentMaps as Neato.Gen3.PersistentMap[]).filter(f => f.enabled)
            if (enabledMaps.length === 1) setPersistentMap(enabledMaps[0].id);
        }
    }, [persistentMaps])

    const [showHeatmap, setShowHeatmap] = useState(false)
    // gen3: bumps, tilts, getting lost or stuck over the last runs, from the black box
    const [showProblems, setShowProblems] = useState(false)
    const [loadedProblems, setLoadedProblems] = useState<{ mapId: string, list: Problem[] }>()
    useEffect(() => {
        if (!showProblems || !persistentMap || robot.type !== RobotType.NeatoGen3) return
        let cancelled = false
        Http.getMapProblems(robot.serial, persistentMap)
            .then(res => { if (!cancelled) setLoadedProblems({ mapId: persistentMap, list: res.data }) })
            .catch(() => {})
        return () => { cancelled = true }
    }, [showProblems, persistentMap, robot.serial, robot.type])
    const problems = showProblems && loadedProblems && loadedProblems.mapId === persistentMap ? loadedProblems.list : undefined
    // the kinds switched off with the chips, and how many of each there are
    const [hiddenKinds, setHiddenKinds] = useState<ReadonlySet<Problem['kind']>>(new Set())
    const problemKinds = useMemo(() => {
        const counts = new Map<Problem['kind'], number>()
        for (const p of problems ?? []) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1)
        return [...counts].sort((a, b) => b[1] - a[1])
    }, [problems])
    const toggleKind = (kind: Problem['kind']) => setHiddenKinds(prev => {
        const next = new Set(prev)
        if (!next.delete(kind)) next.add(kind)
        return next
    })

    // the map's features grouped (user feedback 2026-11-15): each cleaning zone with the no-go lines and
    // no-go zones that lie mostly inside it (the smallest such zone if several), the rest under "no zone";
    // zones and their contents by name
    const groupedFeatures = useMemo(() => {
        const byName = (a: { name?: string }, b: { name?: string }) => (a.name ?? '').localeCompare(b.name ?? '', undefined, { numeric: true })
        const isHead = (b: Zone | NoGoLine) => b.type === 'polygon' && (!('function' in b) || b.function !== 'nogo')
        const heads = (boundaries as (Zone | NoGoLine)[]).filter(isHead).sort(byName)
        const groups = heads.map(zone => ({ zone, children: [] as (Zone | NoGoLine)[] }))
        const loose: (Zone | NoGoLine)[] = []
        for (const b of (boundaries as (Zone | NoGoLine)[]).filter(b => !isHead(b))) {
            const inside = groups.filter(g => b.vertices.filter(v => pointInPolygon(v, g.zone.vertices)).length * 2 >= b.vertices.length)
            const home = inside.sort((a, c) => polygonArea(a.zone.vertices) - polygonArea(c.zone.vertices))[0]
            ;(home ? home.children : loose).push(b)
        }
        groups.forEach(g => g.children.sort(byName))
        return loose.length ? [...groups, { zone: undefined, children: loose.sort(byName) }] : groups
    }, [boundaries])
    // one feature in the list (zone, no-go zone or line)
    const featureItem = (item: Zone | NoGoLine) => (
        <div key={item.id} className={styles.item} style={{ background: withAlpha(item.color, 0.13) }} onClick={() => openInfo(item.id)}>
            <div className={styles.info}>
                <span>{item.name}</span>
                <span className={styles.type} style={{ color: normalizeHex(item.color) ?? undefined }}>
                    {item.type === 'polygon' ?
                        'function' in item ? (item.function === 'cleaning' ? t('map.cleaningZone') : t('map.noGoZone'))
                            : t('map.zone') : t('map.noGoLine')
                    }
                </span>
            </div>
            {(!currentMap || !('promoted' in currentMap) || currentMap.promoted) && (
                <>
                    {(item.type === 'polyline' || item.function === 'nogo') && (<Input type="switch" skipSection={true} value={item.enabled} onChange={() => toggleNoGo(item)} />)}
                    {item.type === 'polygon' && ('function' in item ? item.function === 'cleaning' : true) && (<Button style='primary' disabled={!isDocked(robot)} text={t('map.cleanZone')} onClick={() => cleanZone(item)} />)}
                </>
            )}
        </div>
    )

    // gen3: what the lidar saw over the runs on this map: fixed (walls) and movable (chairs, doors)
    const [showLidar, setShowLidar] = useState(false)
    const [lidarLayer, setLidarLayer] = useState<{ mapId: string, data: MapLidar, img: HTMLCanvasElement } | null | 'none'>()
    useEffect(() => {
        if (!showLidar || !persistentMap || robot.type !== RobotType.NeatoGen3) return
        let cancelled = false
        Http.getMapLidar(robot.serial, persistentMap)
            .then(async res => {
                const v = res.data.values
                const img = await lidarImage(res.data.png, [[v.fixed, COLORS.WALL], [v.movable, MEANING.movable]])
                if (!cancelled) setLidarLayer({ mapId: persistentMap, data: res.data, img })
            })
            .catch(() => { if (!cancelled) setLidarLayer('none') })
        return () => { cancelled = true }
    }, [showLidar, persistentMap, robot.serial, robot.type])
    const lidarShown = showLidar && lidarLayer && lidarLayer !== 'none' && lidarLayer.mapId === persistentMap ? lidarLayer : null

    // gen3: floor type from the brush load over the runs (black box), and carpet areas to add as a zone
    const [showFloor, setShowFloor] = useState(false)
    const [loadedFloor, setLoadedFloor] = useState<{ mapId: string, floor: MapFloor }>()
    useEffect(() => {
        if (!showFloor || !persistentMap || robot.type !== RobotType.NeatoGen3) return
        let cancelled = false
        Http.getMapFloor(robot.serial, persistentMap)
            .then(res => { if (!cancelled) setLoadedFloor({ mapId: persistentMap, floor: res.data }) })
            .catch(() => {})
        return () => { cancelled = true }
    }, [showFloor, persistentMap, robot.serial, robot.type])
    const floorType = showFloor && loadedFloor && loadedFloor.mapId === persistentMap ? loadedFloor.floor : undefined
    // the shown map's size in cells, for turning a carpet area into a zone (normalised vertices)
    const mapSizeRef = useRef<{ width: number, height: number }>(undefined)
    const [heatmapRuns, setHeatmapRuns] = useState(10)
    const { heatmap, loading: heatmapLoading } = useCoverageHeatmap(
        robot.serial, persistentMap, showHeatmap && robot.type === RobotType.NeatoGen3, heatmapRuns)

    const extraDraw = useCallback((ctx, canvas, currentZoom, currentOffset, mapSize) => {
        mapSizeRef.current = mapSize
        if (floorType) drawFloorType(ctx, floorType.cells, currentZoom, currentOffset)
        // coverage of the recent runs under the zones (gen3, switched on in the panel)
        if (heatmap && heatmap.width === mapSize.width) drawHeatmap(ctx, heatmap, currentZoom, currentOffset)
        // the lidar map over the runs: placed by where the robot's frame lies on the map
        if (lidarShown) {
            const { data, img } = lidarShown, { u0, v0, mmPerCell } = data.map
            const u = u0 + data.x0 / mmPerCell, v = v0 - data.y0 / mmPerCell, k = data.cell / mmPerCell
            ctx.save()
            ctx.imageSmoothingEnabled = false
            ctx.drawImage(img, currentOffset.x + u * currentZoom, currentOffset.y + v * currentZoom,
                data.width * k * currentZoom, data.height * k * currentZoom)
            ctx.restore()
        }

        const showBoundaries = mode === 'boundary-edit'
            ? boundaries.filter(b => b.id !== activeBoundaryId)
            : boundaries

        // with the heatmap on, zones are outlines so the coverage below stays readable
        drawZones(ctx, showBoundaries.filter(b => b.type === 'polygon'), currentZoom, currentOffset, mapSize, !!heatmap)
        drawNoGoLines(ctx, showBoundaries.filter(b => b.type === 'polyline'), currentZoom, currentOffset, mapSize)

        // the selected zone or line: a light halo under a thicker stroke in its own colour
        const selected = mode === 'boundary-info' ? boundaries.find(b => b.id === activeBoundaryId) : undefined
        if (selected && selected.vertices.length > 1) {
            ctx.save()
            ctx.beginPath()
            selected.vertices.forEach(([px, py], i) => {
                const x = currentOffset.x + px * mapSize.width * currentZoom
                const y = currentOffset.y + py * mapSize.height * currentZoom
                if (i === 0) ctx.moveTo(x, y)
                else ctx.lineTo(x, y)
            })
            if (selected.type === 'polygon') ctx.closePath()
            ctx.lineJoin = 'round'
            ctx.lineCap = 'round'
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)'
            ctx.lineWidth = 9
            ctx.stroke()
            ctx.strokeStyle = normalizeHex(selected.color) ?? '#ffffff'
            ctx.lineWidth = 4
            ctx.stroke()
            ctx.restore()
        }

        // TODO: rework this base drawing, very hacky for quick release...
        const map = currentMap
        const baseData = map?.base
        const NO_BASE = 2147483647
        // Gen4: base = [x_mm, y_mm, dir_deg] in the map frame. Gen3 stores an
        // object without heading; it is drawn unrotated when present.
        if (map && 'origin' in map && Array.isArray(baseData) && baseData[0] !== NO_BASE && baseData[1] !== NO_BASE) {
            const [originX, originY] = map.origin
            const resolution = map.resolution
            const [imgW, imgH] = map.imgsize
            const normX = ((baseData[0] - originX) / resolution) / imgW
            const normY = ((baseData[1] - originY) / resolution) / imgH
            drawBase(ctx, { x: normX, y: normY, dir: baseData[2] ?? 0 }, currentZoom, currentOffset, mapSize, resolution)
        } else if (Array.isArray(baseData) && baseData[0] !== NO_BASE && robot.type === RobotType.NeatoGen3) {
            drawBase(ctx, { x: baseData[0], y: baseData[1], dir: baseData[2] ?? 0 }, currentZoom, currentOffset, mapSize, 0)
        }

        if (problems?.length) drawProblems(ctx, problems, currentZoom, currentOffset, hiddenKinds)

        // gen3: what its lidar sees right now, when its frame lies on this map
        if (liveScan?.map && liveScan.map.mapId === persistentMap && Date.now() / 1000 - liveScan.t < LIVE_SCAN_FRESH_S) {
            const { u0, v0, mmPerCell } = liveScan.map
            drawLidarPoints(ctx, liveScan.scan.pts.map(([x, y]) => [u0 + x / mmPerCell, v0 - y / mmPerCell]), currentZoom, currentOffset)
        }

        // gen3: the robot where it is now and its way during this clean (fresh positions only); else on
        // its dock, or faded where it was last seen (it logs its position only while it cleans)
        if (livePosition && livePosition.last.mapId === persistentMap && Date.now() / 1000 - livePosition.last.t < LIVE_FRESH_S) {
            drawLiveRobot(ctx, livePosition.points, livePosition.last.heading, currentZoom, currentOffset, 0, mascotImg)
        } else if (robot.type === RobotType.NeatoGen3) {
            const seen = [lastSeen, livePosition?.last].filter((p): p is LivePosition => !!p && p.mapId === persistentMap)
                .sort((a, b) => b.t - a.t)[0]
            const dock = Array.isArray(baseData) && baseData[0] !== NO_BASE && baseData[1] !== NO_BASE
                ? [baseData[0] * mapSize.width, baseData[1] * mapSize.height] as [number, number] : null
            if (isDocked(robot)) {
                if (seen && dock && Math.hypot(seen.u - dock[0], seen.v - dock[1]) < DOCK_NEAR_CELLS) {
                    drawRestRobot(ctx, [seen.u, seen.v], seen.heading, currentZoom, currentOffset, false, undefined, mascotImg)
                } else if (dock) {
                    drawRestRobot(ctx, dock, null, currentZoom, currentOffset, false, undefined, mascotImg)
                }
            } else if (seen && robot.state !== Neato.Gen3.RobotState.BUSY) {
                drawRestRobot(ctx, [seen.u, seen.v], seen.heading, currentZoom, currentOffset, true,
                    t('map.lastSeen', { time: seenTime(seen.t) }), mascotImg)
            }
        }

        if (mode === 'boundary-edit') {
            drawCrosshair(ctx, canvas)
            if (closedAsPolygon) {
                drawZones(ctx, [{ vertices: currentLinePoints, name: '', color: editForm.color, type: 'polygon', id: '', enabled: true }], currentZoom, currentOffset, mapSize)
            }
            drawInProgressPolyline(ctx, currentLinePoints, currentZoom, currentOffset, mapSize, selectedPoint ?? undefined)
        }
    }, [boundaries, activeBoundaryId, mode, currentLinePoints, closedAsPolygon, selectedPoint, editForm.color, currentMap, dockReady, heatmap, lidarShown, livePosition, liveScan, persistentMap, problems, hiddenKinds, floorType, lastSeen, robot, mascotImg])

    // gen3: where it was last seen, again whenever its state changes (a clean ended, it docked)
    const robotState = robot.type === RobotType.NeatoGen3 ? `${robot.state}/${isDocked(robot)}` : ''
    useEffect(() => {
        if (robot.type !== RobotType.NeatoGen3) return
        Http.getLastPosition(robot.serial).then(res => setLastSeen(res.data)).catch(() => {})
    }, [robot.serial, robotState])

    // Fetch boundaries when persistentMap changes
    useEffect(() => {
        if (!persistentMap) return
        // the previous map's zones must neither show nor be saved under this map
        setBoundaries([])
        setLoadedMapId(undefined)
        setBoundariesFailed(false)
        getMapBoundaries();
        setMode('boundaries')
        // phone: start with the sheet folded so the map is visible; the list is a drag/tap away
        setDrawerOpen(false)
    }, [persistentMap])

    const updatePersistentMap = (data: { name: string, enabled: boolean }, mapToChange?: string) => {
        const map = mapToChange || persistentMap;
        if (!map) return;
        return withFeedback(Http.updatePersistentMap(robot.serial, map, data)).finally(() => {
            updatePersistentMaps()
            if (persistentMap) setMode('boundaries')
        })
    }

    // an answer for a map that is no longer shown (switched meanwhile) is dropped
    const shownMapRef = useRef(persistentMap)
    useEffect(() => { shownMapRef.current = persistentMap }, [persistentMap])
    const getMapBoundaries = () => {
        const mapId = persistentMap
        if (!mapId) return
        const show = (list: (NoGoLine | Zone)[]) => {
            if (shownMapRef.current !== mapId) return
            setBoundaries(list)
            setLoadedMapId(mapId)
            setBoundariesFailed(false)
        }
        const failed = () => { if (shownMapRef.current === mapId) setBoundariesFailed(true) }
        if (robot.type === RobotType.NeatoGen4) {
            Http.getBoundaries(robot.serial, mapId).then(res => show(res.data), failed)
        } else {
            fetchGen3MapBoundaries(robot.serial, mapId).then(b => show([...b]), failed)
        }
    }

    // Saving is explicit: the three actions (save a drawing, switch on/off, delete) call saveBoundaries with
    // the list they want; loading never saves. The shown list changes only once the robot (gen3) or the
    // server (gen4) has taken it. If not, everything stays as it was (a drawing too) and a message says why.
    const [saving, setSaving] = useState(false)
    const saveBoundaries = (next: (NoGoLine | Zone)[]): Promise<void> => {
        const mapId = persistentMap
        if (!mapId || loadedMapId !== mapId || saving) return Promise.reject(new Error('not ready to save'))
        setSaving(true)
        const show = (list: (NoGoLine | Zone)[]) => { if (shownMapRef.current === mapId) setBoundaries(list) }
        let request: Promise<unknown>
        if (robot.type === RobotType.NeatoGen4) {
            // a promoted map reaches the robot only by promoting it again: "Saved" once that is done too
            const promoted = !!currentMap && 'promoted' in currentMap && currentMap.promoted
            request = withFeedback(Http.postBoundaries(robot.serial, mapId, next), promoted ? null : 'common.saved').then(() => {
                show(next)
                getMapBoundaries()
                if (promoted) withFeedback(Http.promoteFloorplan(robot.serial, mapId), 'common.saved', 'map.notOnRobot')
                    .then(() => updatePersistentMaps(), () => { /* said so */ })
            })
        } else {
            // The server hands the robot each coordinate rounded to 3 decimals (and a short id, no name or
            // colour), so round the same way here: what the app shows is then what the robot stores.
            // Only the fields it keeps go out (no gen4 `function`), so gen3ReplyBytes predicts its answer.
            const stored: (NoGoLine | Zone)[] = next.map(({ id, name, color, type, vertices, enabled }) =>
                ({ id, name, color, type, vertices: vertices.map(roundPoint), enabled }))
            const sent = stored.map(b => b.type === 'polygon' ? { ...b, relevancy: roundPoint(calcRelevancy(b.vertices)) } : b)
            request = withFeedback(GEN3_COMMANDS.setMapBoundaries(robot.serial, mapId, sent)).then(() => {
                show(stored)
                setCachedGen3Boundaries(robot.serial, mapId, stored)
            })
        }
        return request.then(() => undefined).finally(() => setSaving(false))
    }

    // mode changes
    useEffect(() => {
        if (mode === 'boundaries') setActiveBoundaryId(undefined)
        if (mode === 'map-edit') {
            const pmap = currentMap
            if (!pmap) return;
            setMapEditForm({
                name: pmap.name,
                enabled: 'enabled' in pmap ? pmap.enabled : false // TODO: meh fix
            })
        }
        if (mode !== 'boundary-edit') {
            setCurrentLinePoints([])
            setClosedAsPolygon(false)
            return
        }
        const existingBoundary = boundaries.find(b => b.id === activeBoundaryId);
        setEditForm({
            name: existingBoundary?.name ?? '',
            // New boundary: first preset not used on this map. Existing one with a
            // malformed colour (old un-padded random hex): also fall back to a preset.
            color: normalizeHex(existingBoundary?.color) ?? pickUnusedPreset(boundaries.map(b => b.color)),
            zoneType: existingBoundary
                ? (existingBoundary.type === 'polygon'
                    ? (existingBoundary.function === 'cleaning' ? BoundaryTypes.CLEANING_ZONE : BoundaryTypes.NOGO_ZONE)
                    : BoundaryTypes.NOGO_LINE)
                : pendingKind // new feature: the kind picked in the Add-feature chooser
        });
        setCurrentLinePoints(existingBoundary?.vertices || [])
        setClosedAsPolygon(existingBoundary?.type === 'polygon')
        setDrawerOpen(false) // draw first; Done opens name and colour
    }, [mode])

    // gen3 byte budget: the robot's answer to a save must stay within GEN3_REPLY_LIMIT, see gen3Budget.ts
    const isGen3 = robot.type === RobotType.NeatoGen3
    const bytesUsed = isGen3 ? gen3ReplyBytes(boundaries) : 0
    const bytesLeft = GEN3_REPLY_LIMIT - bytesUsed
    // the feature being drawn, as it would be saved
    const draftBytes = isGen3 && mode === 'boundary-edit'
        ? gen3ReplyBytes(upsertPreserveOrder(boundaries, {
            id: activeBoundaryId ?? '', name: editForm.name, color: editForm.color, enabled: true,
            type: closedAsPolygon ? 'polygon' as const : 'polyline' as const, vertices: currentLinePoints,
        }))
        : 0
    const draftTooBig = draftBytes > GEN3_REPLY_LIMIT
    // more points only while their bytes still fit, and never more than 10 per feature
    const editMaxPoints = isGen3
        ? Math.max(0, Math.min(GEN3_MAX_POINTS_PER_BOUNDARY,
            currentLinePoints.length + Math.floor((GEN3_REPLY_LIMIT - draftBytes) / GEN3_POINT_BYTES)))
        : undefined
    const lineBytes = gen3FeatureBytes('polyline', 2) // the smallest line
    const minFeatureBytes = (kind: BoundaryTypes) => kind === BoundaryTypes.NOGO_LINE ? lineBytes : gen3FeatureBytes('polygon', 3)
    const kindBlocked = (kind: BoundaryTypes) => isGen3 && minFeatureBytes(kind) > bytesLeft

    // Done: a line needs 2 points, a zone 3 (Done closes it)
    const isDesktop = useIsDesktop()
    const isZoneKind = editForm.zoneType !== BoundaryTypes.NOGO_LINE
    const canFinish = closedAsPolygon || currentLinePoints.length >= (isZoneKind ? 3 : 2)

    const saveEditBoundary = () => {
        if (draftTooBig) return
        const id = activeBoundaryId ?? uuidv4();
        const updated = {
            id,
            name: editForm.name,
            color: editForm.color,
            function: closedAsPolygon ? ((robot.type !== RobotType.NeatoGen4 || editForm.zoneType === BoundaryTypes.CLEANING_ZONE) ? 'cleaning' as const : 'nogo' as const) : 'nogo' as const,
            type: closedAsPolygon ? 'polygon' as const : 'polyline' as const,
            vertices: currentLinePoints,
            enabled: true
        };
        // back to where it was opened from only once it is saved; if not, the drawing stays to try again
        saveBoundaries(upsertPreserveOrder(boundaries, updated)).then(() => setMode(returnFromEditMode), () => { /* said so */ })
    };

    // a carpet area (gen3, floor type) as a new cleaning zone: its rectangle, if the robot has room for it
    const carpetZone = (patch: MapFloor['patches'][number]): Zone | undefined => {
        const size = mapSizeRef.current
        if (!size) return undefined
        return {
            id: uuidv4(),
            name: t(patch.kind === 'high' ? 'map.floor.carpetZone' : 'map.floor.runnerZone'),
            color: pickUnusedPreset(boundaries.map(b => b.color)),
            type: 'polygon' as const,
            vertices: patch.rect.map(([u, v]): Point => [u / size.width, v / size.height]),
            enabled: true,
        }
    }
    const carpetZoneFits = (zone: Zone | undefined) => !!zone && gen3ReplyBytes([...boundaries, zone]) <= GEN3_REPLY_LIMIT

    const updateForm = <T extends object>(update: UseState<T>, patch: Partial<T>) => {
        update(prev => ({ ...prev, ...patch }))
    }

    const toggleNoGo = (item: NoGoLine | Zone) => {
        const next = upsertPreserveOrder(boundaries, { ...item, enabled: !item.enabled })
        // a switched-off line costs the robot nothing; switching it on again needs its bytes back
        if (isGen3 && !item.enabled && gen3ReplyBytes(next) > GEN3_REPLY_LIMIT) {
            showToast(t('map.lineNoRoom', { left: Math.max(0, bytesLeft), need: gen3ReplyBytes(next) - bytesUsed }), false)
            return
        }
        saveBoundaries(next).catch(() => { /* said so */ })
    };

    const deleteBoundary = (id: string) => {
        saveBoundaries(boundaries.filter(boundary => boundary.id !== id)).then(() => setMode('boundaries'), () => { /* said so */ })
    };

    // select a zone or line, from the list or by tapping it on the map: the panel shows its details
    const openInfo = (id: string) => {
        setMode('boundary-info')
        setActiveBoundaryId(id)
        setDrawerOpen(true)
    }

    // a tap on the map while viewing the features: select what is there; on empty map, back to the list
    const onBoundaryTap = (id: string | null) => {
        if (id) openInfo(id)
        else if (mode === 'boundary-info') {
            setMode('boundaries')
            setDrawerOpen(false)
        }
    }

    const openEdit = (id: string) => {
        if (mode !== 'boundaries' && mode !== 'boundary-info') return;
        SetReturnFromEditMode(mode)
        setMode('boundary-edit')
        setActiveBoundaryId(id)
    }

    const handleBackBtn = () => {
        if (mode === 'map-edit' || mode === 'boundary-info') setMode('boundaries')
    }

    const getTitle = () => {
        switch (mode) {
            case 'boundaries':
            case 'map-edit':
                return t('map.mapTitle', { name: currentMap?.name ?? '' })
            case 'boundary-info': return ' '
            case 'boundary-edit':
                return t('map.editBoundary')
        }
    }

    const mapRow = (map: NonNullable<typeof persistentMaps>[number]) => (
        <div key={map.id} className={`${styles.item} ${map.id === persistentMap ? styles.currentMap : ''}`} onClick={() => chooseMap(map.id)}>
            <div className={styles.info}>
                <span>{map.name}</span>
                <span className={styles.type}>{new Date('created_at' in map ? map.created_at : map.id).toLocaleDateString()}</span>
            </div>
            <div onClick={e => e.stopPropagation()}>
                {'enabled' in map
                    ? <Input type="switch" skipSection={true} value={map.enabled} onChange={() => updatePersistentMap({ name: map.name, enabled: !map.enabled }, map.id)} />
                    : <PromoteDemoteBtn robot={robot} map={map} onSuccess={updatePersistentMaps} />}
            </div>
        </div>
    )

    // TODO: user should be able to customize what modes etc
    const cleanZone = async (zone: Zone) => {
        if (!persistentMap) return
        if (robot.type === RobotType.NeatoGen3) {
            GEN3_COMMANDS.startCleaningZone(robot.serial, persistentMap, zone.id, getGen3CleaningMode(), getGen3NavigationMode())
            return;
        }
        const promotedFloorplan = await getPromotedFloorplan();
        if (!promotedFloorplan) return // TODO: ERROR (will do when i do gen3)
        GEN4_COMMANDS.startCleaning(robot.serial, getGen4CleaningMode(), getGen4NavigationMode(), promotedFloorplan.id, true, [zone.id])
    }

    return (
        <div className={styles.container}>
            <div className={styles.mapArea} style={{ '--ruler': `${RULER_PX}px` } as CSSProperties}>
                {persistentMap ? (
                    <MapCanvas
                        mapId={persistentMap}
                        mode={mode}
                        extraDraw={extraDraw}
                        redrawKey={extraDraw}
                        currentLinePoints={currentLinePoints}
                        setCurrentLinePoints={setCurrentLinePoints}
                        closedAsPolygon={closedAsPolygon}
                        setClosedAsPolygon={setClosedAsPolygon}
                        // a No-Go Line stays an open line: no closing into a polygon
                        allowClose={editForm.zoneType !== BoundaryTypes.NOGO_LINE}
                        setDrawerOpen={setDrawerOpen}
                        // gen3: at most 10 points per feature, and only as many as the byte budget leaves
                        maxPoints={editMaxPoints}
                        selectedPoint={selectedPoint}
                        setSelectedPoint={setSelectedPoint}
                        mmPerPixel={floorplan?.resolution}
                        boundaries={boundaries}
                        onBoundaryTap={onBoundaryTap}
                        onAddHere={(at) => { if (!canEdit) return; setPendingCenter(at); setFeatureChooserOpen(true) }}
                        centerOn={centerOn}
                    />
                ) : (
                    <canvas className={styles.canvas} />
                )}

                {!persistentMaps && !!mapsError && (
                    <div className={styles.emptyState}>
                        <p>{t('map.mapsFailed')}</p>
                        <Button text={t('common.retry')} style='primary' onClick={() => updatePersistentMaps().catch(() => { /* still shown */ })} />
                    </div>
                )}

                {!persistentMap && persistentMaps && (
                    <div className={styles.emptyState}>
                        {exploring ? <p>{t('map.exploring')}</p> : persistentMaps.length === 0 && <>
                            <h2>{t('map.noMapsTitle')}</h2>
                            <p>{robot.type === RobotType.NeatoGen4 ? t('map.gen4SelectMapGuide') : t('map.noMaps')}</p>
                            <Button text={t('map.exploreNewMap')} style='primary' disabled={!isDocked(robot)} onClick={() => setExploreConfirmOpen(true)} />
                            {!isDocked(robot) && <p>{t('map.cannotExploreNewMap')}</p>}
                        </>}
                    </div>
                )}

                {mode === 'boundary-edit' && (selectedPoint === null || !currentLinePoints[selectedPoint]) && (
                    <div className={`${styles.mapBar} ${styles.drawing}`}>
                        <div className={styles.drawBar}>
                            <strong>{t(FEATURE_TEXT[editForm.zoneType].name)}</strong>
                            {editMaxPoints !== undefined && (
                                <span className={currentLinePoints.length >= editMaxPoints ? styles.drawLimit : ''}>
                                    {t('map.drawPoints', { count: currentLinePoints.length, max: editMaxPoints })}
                                </span>
                            )}
                            {isGen3 && (
                                <span className={`${styles.drawBytes} ${GEN3_REPLY_LIMIT - draftBytes < GEN3_POINT_BYTES ? styles.full : ''}`}
                                    title={t('map.byteBudget', { used: draftBytes, max: GEN3_REPLY_LIMIT })}>
                                    <i style={{ width: `${Math.min(100, draftBytes / GEN3_REPLY_LIMIT * 100)}%` }} />
                                </span>
                            )}
                            <div className={styles.drawButtons}>
                                <Button text={t('common.cancel')} style='fail' onClick={() => setMode(returnFromEditMode)} />
                                {!isDesktop && (
                                    <Button text={t('map.drawDone')} style='success' disabled={!canFinish} onClick={() => {
                                        if (isZoneKind) setClosedAsPolygon(true)
                                        setDrawerOpen(true)
                                    }} />
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {persistentMap && mode !== 'boundary-edit' && (
                    <div className={styles.mapBar}>
                        <button className={styles.mapChip} onClick={() => setSwitcherOpen(true)}>
                            {currentMap?.name || t('map.chooseMap')} <FaChevronDown size={12} />
                        </button>
                        {exploring && <span className={styles.mapNote}>{t('map.exploring')}</span>}
                        {newMapId === persistentMap && (
                            <div className={styles.mapNote}>
                                <span>{t('map.newMapName')}</span>
                                <Input type="text" skipSection={true} value={newMapName} onChange={setNewMapName} />
                                <Button text={t('common.save')} style='success' disabled={!newMapName.trim()} onClick={() => {
                                    // the prompt stays until the name is really saved
                                    updatePersistentMap({ name: newMapName.trim(), enabled: currentMap && 'enabled' in currentMap ? currentMap.enabled : true })
                                        ?.then(() => setNewMapId(undefined), () => { /* "Not saved" is shown; try again */ })
                                }} />
                            </div>
                        )}
                    </div>
                )}
            </div>

            {persistentMap && <Drawer
                sidePanel
                open={drawerOpen}
                handle={true}
                showBackButton={['map-edit', 'boundary-info'].includes(mode)}
                onBackButtonClick={handleBackBtn}
                onOpenChange={setDrawerOpen}
                maxHeightPercent={mode === 'boundary-edit' ? 60 : undefined} // editing: the zone stays in sight
                title={getTitle()}
            >
                {mode === 'map-edit' && mapEditform && persistentMap && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                        <Input
                            type="text"
                            label={t('common.name')}
                            value={mapEditform.name}
                            onChange={(name) => updateForm(setMapEditForm, { name })} />
                        {robot.type === RobotType.NeatoGen3 && (
                            <Input type="switch" label={t('common.enabled')} value={mapEditform.enabled} onChange={(enabled) => updateForm(setMapEditForm, { enabled })} />
                        )}
                        <Button text={t('common.save')} style='success' onClick={() => {
                            updatePersistentMap(mapEditform);
                        }} />
                        {robot.type === RobotType.NeatoGen4 &&
                            floorplan?.in_maps_list && !floorplan.promoted && (
                                <div style={{ padding: '1rem 0' }}>
                                    <Button text={t('map.stopUsingAsFloormap')} style='fail' onClick={() =>
                                        withFeedback(Http.postUnuseMapAsFloorPlan(robot.serial, persistentMap)).then(() => {
                                            setMode('boundaries')
                                            updatePersistentMaps()
                                        })} />
                                </div>
                            )}

                        {robot.type === RobotType.NeatoGen3 && (
                            <div style={{ padding: '1rem 0' }}>
                                <Button text={t('common.delete')} style='fail' onClick={() => withFeedback(Http.deleteFloorplan(robot.serial, persistentMap)).then(updatePersistentMaps).then(() => setMode('boundaries'))} />
                            </div>
                        )}
                    </div>
                )}

                {mode === 'boundary-edit' && (
                    <EditBoundaryDetails
                        currentLinePoints={currentLinePoints}
                        closedAsPolygon={closedAsPolygon}
                        setDrawerOpen={setDrawerOpen}
                        save={saveEditBoundary}
                        name={editForm.name}
                        color={editForm.color}
                        zoneType={editForm.zoneType}
                        setName={(name) => updateForm(setEditForm, { name })}
                        setColor={(color) => updateForm(setEditForm, { color })}
                        setZoneType={(zoneType) => updateForm(setEditForm, { zoneType })}
                        cancel={() => {
                            setMode(returnFromEditMode)
                        }}
                        supportsZoneType={robot.type === RobotType.NeatoGen4}
                        tooBig={draftTooBig ? { bytes: draftBytes, max: GEN3_REPLY_LIMIT } : undefined}
                        saving={saving}
                    />
                )}

                {mode === 'boundary-info' && activeBoundaryId && (
                    <BoundaryDetails
                        map={currentMap}
                        boundary={boundaries.find(b => b.id === activeBoundaryId)!}
                        docked={isDocked(robot)}
                        deleteBoundary={deleteBoundary}
                        toggleEnabled={toggleNoGo}
                        editBoundary={() => {
                            setMode('boundary-edit');
                            SetReturnFromEditMode(mode)
                        }}
                        onCleanZone={(zone) => cleanZone(zone)}
                    />
                )}

                {mode === 'boundaries' && (
                    <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'end' }}>
                            {robot.type === RobotType.NeatoGen4 ? (
                                floorplan && <PromoteDemoteBtn robot={robot} map={floorplan} onSuccess={updatePersistentMaps} />
                            ) : (
                                <span>{(currentMap as Neato.Gen3.PersistentMap | undefined)?.enabled ? t('common.enabled') : t('common.disabled')}</span>
                            )}

                            <Button text={t('map.editMapDetails')} style='primary' onClick={() => setMode('map-edit')} />
                        </div>
                        {robot.type === RobotType.NeatoGen3 && (
                            <div className={styles.heatmap}>
                                <Input type="switch" label={t('map.heatmap')} value={showHeatmap} onChange={setShowHeatmap} />
                                {showHeatmap && (
                                    <>
                                        <Input
                                            type="dropdown"
                                            label={t('map.heatmapRuns')}
                                            options={[10, 30].map(n => ({ value: n, label: t('map.heatmapLastRuns', { count: n }) }))}
                                            value={heatmapRuns}
                                            onChange={setHeatmapRuns}
                                        />
                                        <div className={styles.heatmapLegend}>
                                            <span>{t('map.heatmapRarely')}</span>
                                            {HEATMAP_ALPHAS.map(alpha => <i key={alpha} style={{ opacity: alpha }} />)}
                                            <span>{t('map.heatmapOften')}</span>
                                            <i className={styles.never} />
                                            <span>{t('map.heatmapNever')}</span>
                                        </div>
                                        <span className={styles.heatmapInfo}>
                                            {heatmapLoading ? t('common.loading') : t('map.heatmapCount', { runs: heatmap?.runs ?? 0 })}
                                            {!heatmapLoading && !!heatmap?.blackBoxRuns && ` · ${t('map.heatmapBlackBox', { count: heatmap.blackBoxRuns })}`}
                                        </span>
                                    </>
                                )}
                            </div>
                        )}
                        {robot.type === RobotType.NeatoGen3 && (
                            <div className={styles.heatmap}>
                                <Input type="switch" label={t('map.floor.title')} value={showFloor} onChange={setShowFloor} />
                                {showFloor && (
                                    <>
                                        <div className={styles.heatmapLegend}>
                                            <i style={{ background: FLOOR_COLORS[3] }} /><span>{t('map.floor.high')}</span>
                                            <i style={{ background: FLOOR_COLORS[2] }} /><span>{t('map.floor.runner')}</span>
                                        </div>
                                        {!floorType && <span className={styles.heatmapInfo}>{t('common.loading')}</span>}
                                        {floorType && floorType.cells.length === 0 && <span className={styles.heatmapInfo}>{t('map.floor.none')}</span>}
                                        {floorType?.patches.map((patch, i) => {
                                            const zone = carpetZone(patch)
                                            const fits = carpetZoneFits(zone)
                                            return (
                                                <div key={i} className={styles.heatmapInfo}>
                                                    {t(patch.kind === 'high' ? 'map.floor.highArea' : 'map.floor.runnerArea', { area: patch.areaM2.toFixed(1) })}
                                                    {' '}
                                                    <Button text={t('map.floor.addZone')} style='primary' disabled={!canEdit || !fits || saving}
                                                        onClick={() => { if (zone && fits) saveBoundaries([...boundaries, zone]).catch(() => { /* said so */ }) }} />
                                                    {!fits && <span> {t('map.floor.noRoom')}</span>}
                                                </div>
                                            )
                                        })}
                                    </>
                                )}
                            </div>
                        )}
                        {robot.type === RobotType.NeatoGen3 && (
                            <div className={styles.heatmap}>
                                <Input type="switch" label={t('map.lidar.title')} value={showLidar} onChange={setShowLidar} />
                                {showLidar && (
                                    <>
                                        <div className={styles.heatmapLegend}>
                                            <i style={{ background: COLORS.WALL }} /><span>{t('map.lidar.fixed')}</span>
                                            <i style={{ background: MEANING.movable }} /><span>{t('map.lidar.movable')}</span>
                                        </div>
                                        <span className={styles.heatmapInfo}>
                                            {lidarLayer === 'none' ? t('map.lidar.none')
                                                : lidarShown ? t('map.lidar.runs', { count: lidarShown.data.runs }) : t('common.loading')}
                                        </span>
                                    </>
                                )}
                            </div>
                        )}
                        {robot.type === RobotType.NeatoGen3 && (
                            <div className={styles.heatmap}>
                                <Input type="switch" label={t('map.problems')} value={showProblems} onChange={setShowProblems} />
                                {showProblems && (
                                    <>
                                        <div className={styles.problemChips}>
                                            {problemKinds.map(([kind, count]) => (
                                                <button key={kind} type="button" aria-pressed={!hiddenKinds.has(kind)}
                                                    className={hiddenKinds.has(kind) ? styles.chipOff : styles.chip}
                                                    onClick={() => toggleKind(kind)}>
                                                    {PROBLEM_ICONS[kind]} {t(`map.problem.${kind}`)} <b>{count}</b>
                                                </button>
                                            ))}
                                        </div>
                                        {problemKinds.some(([k]) => k === 'bump') && <span className={styles.heatmapInfo}>{t('map.bumpHaze')}</span>}
                                        <span className={styles.heatmapInfo}>
                                            {problems ? t('map.problemsCount', { count: problems.length }) : t('common.loading')}
                                        </span>
                                    </>
                                )}
                            </div>
                        )}
                        <hr />
                        <div className={styles.buttonContainer}>
                            <Button text={t('map.addFeature')} style='primary' disabled={!canEdit} onClick={() => { setPendingCenter(null); setFeatureChooserOpen(true) }} />
                        </div>
                        {!canEdit && (
                            <p className={styles.tapHint}>
                                {boundariesFailed ? <>{t('map.boundariesFailed')} <Button text={t('common.retry')} style='secondary' onClick={getMapBoundaries} /></> : t('common.loading')}
                            </p>
                        )}
                        {boundaries.length > 0 && <p className={styles.tapHint}>{t('map.tapHint')}</p>}
                        {isGen3 && canEdit && (
                            <div className={styles.budget}>
                                <div className={styles.budgetBar}>
                                    <i className={bytesLeft < lineBytes ? styles.budgetFull : ''}
                                        style={{ width: `${Math.min(100, bytesUsed / GEN3_REPLY_LIMIT * 100)}%` }} />
                                </div>
                                <p className={styles.tapHint}>
                                    {t('map.byteBudget', { used: bytesUsed, max: GEN3_REPLY_LIMIT })}
                                    {' '}{t('map.byteBudgetLines', { count: Math.max(0, Math.floor(bytesLeft / lineBytes)) })}
                                </p>
                            </div>
                        )}

                        <div className={styles.featureList}>
                            {groupedFeatures.map(group => (
                                <div key={group.zone?.id ?? 'none'} className={styles.featureGroup}>
                                    {group.zone ? featureItem(group.zone) : <span className={styles.groupTitle}>{t('map.noZone')}</span>}
                                    {group.children.length > 0 && (
                                        <div className={styles.groupChildren} style={{ borderColor: normalizeHex(group.zone?.color) ?? undefined }}>
                                            {group.children.map(child => featureItem(child))}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>

                    </div>
                )}
                {robot.type === RobotType.NeatoGen4 && mode === 'boundaries' && (
                    <span style={{ width: '90%', display: 'flex', margin: 'auto auto 0 auto', paddingTop: '1rem', opacity: 0.5, textAlign: 'center', fontSize: '1.3rem' }}>
                        {t('map.gen4UpdateBugHint')}
                    </span>
                )}
            </Drawer>}

            <Drawer open={switcherOpen} handle={false} onOpenChange={setSwitcherOpen} title={t('map.chooseMap')}
                footer={<>
                    <Button text={t('map.exploreNewMap')} style='primary' disabled={!isDocked(robot) || exploring} onClick={() => setExploreConfirmOpen(true)} />
                    {!isDocked(robot) && !exploring && <p className={styles.tapHint}>{t('map.cannotExploreNewMap')}</p>}
                </>}>
                <div className={styles.featureList}>
                    <p className={styles.tapHint}>{t('map.mapsHint')}</p>
                    {persistentMaps?.filter(isActive).map(mapRow)}
                    {offMaps.length > 0 && (
                        <details className={styles.olderMaps}>
                            <summary>{t('map.mapsOff', { count: offMaps.length })}</summary>
                            {offMaps.map(mapRow)}
                        </details>
                    )}
                </div>
            </Drawer>

            <Drawer open={exploreConfirmOpen} handle={false} onOpenChange={setExploreConfirmOpen} title={t('map.exploreTitle')}
                footer={<div className={styles.editBoundaryActionButtons}>
                    <Button text={t('common.cancel')} style='fail' onClick={() => setExploreConfirmOpen(false)} />
                    <Button text={t('map.exploreStart')} style='success' disabled={!isDocked(robot)} onClick={startExplore} />
                </div>}>
                <p>{t('map.exploreText')} {robot.type === RobotType.NeatoGen4 ? t('map.gen4SelectMapGuide') : t('map.exploreDone')}</p>
            </Drawer>

            <Drawer open={featureChooserOpen} handle={false} onOpenChange={setFeatureChooserOpen} title={t('map.chooseFeature')}>
                <div className={styles.featureChooser}>
                    {(robot.type === RobotType.NeatoGen4
                        ? [BoundaryTypes.CLEANING_ZONE, BoundaryTypes.NOGO_ZONE, BoundaryTypes.NOGO_LINE]
                        : [BoundaryTypes.CLEANING_ZONE, BoundaryTypes.NOGO_LINE]
                    ).map(kind => (
                        <button key={kind} className={styles.featureChoice}
                            disabled={kindBlocked(kind)}
                            onClick={() => {
                                setPendingKind(kind)
                                setFeatureChooserOpen(false)
                                openEdit(uuidv4())
                                if (pendingCenter) setCenterOn([...pendingCenter]) // a fresh value re-centres
                                setPendingCenter(null)
                            }}>
                            <span className={styles.featureChoiceName}>{t(FEATURE_TEXT[kind].name)}</span>
                            <span className={styles.featureChoiceDesc}>{t(FEATURE_TEXT[kind].desc)}</span>
                            {kindBlocked(kind) && (
                                <span className={styles.featureChoiceReason}>
                                    {t('map.byteBudgetReason', { left: Math.max(0, bytesLeft), need: minFeatureBytes(kind) })}
                                </span>
                            )}
                        </button>
                    ))}
                </div>
            </Drawer>
        </div>
    )
}

interface BoundaryDetailsProps {
    map?: Floorplan | Neato.Gen3.PersistentMap
    boundary: NoGoLine | Zone
    docked: boolean
    editBoundary: (id: string) => void
    deleteBoundary: (id: string) => void
    toggleEnabled: (boundary: NoGoLine | Zone) => void
    onCleanZone: (boundary: Zone) => void
}

const BoundaryDetails = (props: BoundaryDetailsProps) => {
    const { t } = useTranslation()
    return (
        <div className={styles.boundaryDetails}>
            <div className={styles.featureList}>
                <div className={styles.item} style={{ background: withAlpha(props.boundary.color, 0.13) }}>
                    <div className={styles.info}>
                        <span>{props.boundary.name}</span>
                        <span className={styles.type} style={{ color: normalizeHex(props.boundary.color) ?? undefined }}>
                            {props.boundary.type === 'polygon' ?
                                'function' in props.boundary ? (props.boundary.function === 'cleaning' ? t('map.cleaningZone') : t('map.noGoZone'))
                                    : t('map.zone') : t('map.noGoLine')
                            }
                        </span>
                    </div>
                    {(props.map && 'promoted' in props.map ? props.map.promoted : true) && (
                        <>
                            {(props.boundary.type === 'polyline' || props.boundary.function === 'nogo') && (<Input type="switch" skipSection={true} value={props.boundary.enabled} onChange={() => props.toggleEnabled(props.boundary)} />)}
                            {props.boundary.type === 'polygon' && ('function' in props.boundary ? props.boundary.function === 'cleaning' : true) && (<Button style='primary' disabled={!props.docked} text={t('map.cleanZone')} onClick={() => props.onCleanZone(props.boundary as Zone)} />)}
                        </>
                    )}
                </div>
            </div>

            <div className={styles.zoneActions}>
                {/* TODO: add a scheduiling feature here in the future */}
                {/* {props.boundary.type === 'polygon' && (
                    <Button text={t('map.addSchedule')} style='secondary' onClick={() => console.log('Add schedule')} />
                )} */}
                <Button text={t('common.edit')} style='primary' onClick={() => props.editBoundary(props.boundary.id)} />
                <Button text={t('common.delete')} style='fail' onClick={() => props.deleteBoundary(props.boundary.id)} />
            </div>
        </div>
    )
}


enum BoundaryTypes {
    NOGO_LINE = 'nogo-line',
    NOGO_ZONE = 'nogo-zone',
    CLEANING_ZONE = 'cleaning-zone',
}

// i18n keys of each feature kind: its name, and what it does (feature chooser)
const FEATURE_TEXT = {
    [BoundaryTypes.CLEANING_ZONE]: { name: 'map.cleaningZone', desc: 'map.featureCleaningZoneDesc' },
    [BoundaryTypes.NOGO_ZONE]: { name: 'map.noGoZone', desc: 'map.featureNoGoZoneDesc' },
    [BoundaryTypes.NOGO_LINE]: { name: 'map.noGoLine', desc: 'map.featureNoGoLineDesc' },
} as const

interface EditBoundaryDetailsProps {
    currentLinePoints: Point[]
    closedAsPolygon: boolean
    name: string,
    setName: (name: string) => void;
    color: string,
    setColor: (color: string) => void;
    zoneType: BoundaryTypes;
    setZoneType: (zoneType: BoundaryTypes) => void;
    save: () => void
    cancel: () => void
    setDrawerOpen: (open: boolean) => void;
    supportsZoneType: boolean
    // gen3: the map would be too big for the robot with this feature as it is
    tooBig?: { bytes: number, max: number }
    saving: boolean // waiting for the robot: no second save meanwhile
}

const EditBoundaryDetails = (props: EditBoundaryDetailsProps) => {
    const { t } = useTranslation()
    return (
        <div className={styles.editBoundaryDetails}>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <Input
                    type="text"
                    label={t('common.name')}
                    value={props.name}
                    onChange={(value) => props.setName(value)} />

                {props.currentLinePoints.length > 1 ? (
                    <Input
                        type="select"
                        label={props.supportsZoneType && props.closedAsPolygon ? t('map.zoneType') : t('common.type')}
                        options={[
                            {
                                value: props.closedAsPolygon ? BoundaryTypes.CLEANING_ZONE : BoundaryTypes.NOGO_LINE,
                                label: props.closedAsPolygon ? (props.supportsZoneType ? t('map.cleaning') : t('map.zone')) : t('map.noGoLine')
                            },
                            ...((props.supportsZoneType && props.closedAsPolygon) ? [{ value: BoundaryTypes.NOGO_ZONE, label: t('map.noGo') }] : [])
                        ]}
                        value={props.closedAsPolygon ? (props.supportsZoneType ? props.zoneType : BoundaryTypes.CLEANING_ZONE) : BoundaryTypes.NOGO_LINE}
                        onChange={(zoneType) => {
                            if (!props.supportsZoneType) return;
                            props.setZoneType(zoneType)
                        }}
                        extraInfo={
                            props.closedAsPolygon ?
                                t('map.polygonHint') :
                                t('map.lineHint')
                        }
                    />
                ) : (
                    <Input
                        type="custom"
                        label={t('common.type')}
                        extraInfo={t('map.drawHint')}>
                        <Button text={t('map.drawBoundary')} style='primary' onClick={() => props.setDrawerOpen(false)} />
                    </Input>
                )}

                <Input type="custom" label={t('map.color')}>
                    <ColorPicker value={props.color} onChange={props.setColor} />
                </Input>
            </div>


            {props.tooBig && (
                <p className={styles.featureChoiceReason}>{t('map.byteBudgetTooBig', props.tooBig)}</p>
            )}
            <div className={styles.editBoundaryActionButtons}>
                <Button text={t('common.cancel')} style='fail' onClick={() => props.cancel()} />
                <Button text={props.saving ? t('common.saving') : t('common.save')} style='success' disabled={!!props.tooBig || props.saving} onClick={() => props.save()} />
            </div>
        </div>
    )
}

interface PromoteDemoteBtnProps {
    robot: Robot,
    map: Floorplan
    onSuccess: () => void
}
const PromoteDemoteBtn = ({ robot, map, onSuccess }: PromoteDemoteBtnProps) => {
    const { t } = useTranslation()
    return <Button text={map.promoted ? t('map.demote') : t('map.promote')} onClick={() => {
        withFeedback(map.promoted ? Http.deleteFloorplan(robot.serial, map.id) : Http.promoteFloorplan(robot.serial, map.id))
            .finally(() => onSuccess())
    }} style={map.promoted ? 'fail' : 'success'} />
}
