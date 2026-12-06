import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useTranslation } from 'react-i18next'
import { IoMdPause, IoMdPlay } from 'react-icons/io'
import { FaStop } from 'react-icons/fa'
import { TbHome, TbLeaf } from 'react-icons/tb'
import { FaFan } from 'react-icons/fa'
import { MdError, MdWarning } from 'react-icons/md'
import styles from './display.module.scss'
import { useApp } from '../../context/useApp'
import { useRobot } from '../../context/useRobot'
import { BASE_PATH, Http } from '../../http'
import { GEN3_COMMANDS } from '../../http/gen3'
import { Neato, RobotType } from '../../types'
import { CleaningCategory, CleaningMode } from '../../types/neato/gen3/state'
import { getRobotStateKey } from '../../utils/state'
import { getGen3CleaningMode, getGen3NavigationMode, GEN3_MODE_KEY } from '../../utils/modes'
import { fetchAllGen3Boundaries, getCachedZones } from '../../loaders/gen3Boundaries'
import { usePersistentMaps } from '../../loaders/resources'
import { isDocked } from '../../components/topbar/robotInfo'
import Battery from '../../components/battery/Battery'
import LiveLidarView from '../../components/map/LiveLidarView'
import RunMap from '../../components/map/map'
import { showToast, withFeedback } from '../../components/toast/toast'
import { formatDuration } from '../../utils/duration'
import { useUnits } from '../../units'
import { useMascot } from '../../mascot'

// A wall display for one gen3 robot (e.g. an old Android car radio, or a Home Assistant webpage
// dashboard): landscape, no scrolling, no top bar or navigation. /display?robot=<name or serial>.
// Zones start with a second tap, so a touch in passing starts nothing.

const ARM_MS = 4000            // a zone button stays armed this long after the first tap
const DIM_AFTER_MS = 5 * 60_000 // idle on the base and untouched this long: the screen dims

type RunWithExtras = Neato.Gen3.CleaningRun['run'] & { zone?: { name?: string }, coverage?: { percent?: number } }

function useClock() {
    const [now, setNow] = useState(() => new Date())
    useEffect(() => {
        const id = window.setInterval(() => setNow(new Date()), 15_000)
        return () => clearInterval(id)
    }, [])
    return now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

// picks the robot named in ?robot= (name or serial, any case) once the robot list is there
function useRobotFromQuery() {
    const [params] = useSearchParams()
    const { robots, robot, selectRobot } = useApp()
    const wanted = params.get('robot')?.toLowerCase()
    useEffect(() => {
        if (!wanted || !robots) return
        const serial = Object.entries(robots).find(([s, info]) => s.toLowerCase() === wanted || info.name.toLowerCase() === wanted)?.[0]
        if (serial && serial !== robot?.serial) selectRobot(serial)
    }, [wanted, robots, robot?.serial]) // eslint-disable-line react-hooks/exhaustive-deps
}

// the screen's size in the server's access log (GET /favicon-vacuula.svg?display=WxH@dpr), so a
// display's layout can be checked without typing anything on it
function useReportSize() {
    useEffect(() => {
        let timer: number | undefined
        const report = () => {
            clearTimeout(timer)
            timer = window.setTimeout(() => {
                fetch(`${BASE_PATH}/favicon-vacuula.svg?display=${innerWidth}x${innerHeight}@${devicePixelRatio}`, { cache: 'no-store' }).catch(() => { })
            }, 1000)
        }
        report()
        addEventListener('resize', report)
        return () => { clearTimeout(timer); removeEventListener('resize', report) }
    }, [])
}

export default function Display() {
    useRobotFromQuery()
    useReportSize()
    const { robot } = useRobot()
    if (robot.type !== RobotType.NeatoGen3) return <div className={styles.unsupported}>Gen3 only</div>
    if (!robot.details) return null // the robot's state isn't there yet
    return <Gen3Display />
}

function Gen3Display() {
    const { t } = useTranslation()
    const { robot } = useRobot()
    const { getGen3State } = useApp()
    const { formatArea } = useUnits()
    const { mascot } = useMascot()
    const clock = useClock()
    if (robot.type !== RobotType.NeatoGen3) throw new Error('gen3 only')

    const cleaningNow = robot.state === Neato.Gen3.RobotState.BUSY || robot.state === Neato.Gen3.RobotState.PAUSED
    const docked = !!isDocked(robot)
    const [lidarShown, setLidarShown] = useState(false)

    // suction for zones started here; navigation as set in the app on this device
    const [mode, setMode] = useState<CleaningMode>(getGen3CleaningMode())
    const toggleMode = () => {
        const next = mode === CleaningMode.ECO ? CleaningMode.NORMAL : CleaningMode.ECO
        setMode(next)
        localStorage.setItem('vacuula.gen3.cleaningMode', String(next))
    }

    // the newest run, reloaded when the robot's state changes (a clean ended)
    const [lastRun, setLastRun] = useState<Neato.Gen3.CleaningRun>()
    useEffect(() => {
        Http.getCleanings(robot.serial).then(res => {
            const runs = [...res.data as Neato.Gen3.CleaningRun[]].sort((a, b) => b.run.start_at.localeCompare(a.run.start_at))
            setLastRun(runs[0])
        }).catch(() => { })
    }, [robot.serial, robot.state])

    // the zones of the switched-on maps
    const { data: maps } = usePersistentMaps()
    const [zonesLoaded, setZonesLoaded] = useState(0)
    useEffect(() => {
        if (!maps) return
        fetchAllGen3Boundaries(robot.serial, maps).then(() => setZonesLoaded(n => n + 1))
    }, [robot.serial, maps])
    const enabledMaps = ((maps ?? []) as Neato.Gen3.PersistentMap[]).filter(m => m.enabled)
    const zones = enabledMaps.flatMap(m => getCachedZones(robot.serial, m.id).map(z => ({ mapId: m.id, id: z.id, name: z.name })))
        .sort((a, b) => a.name.localeCompare(b.name))
    void zonesLoaded

    // first tap arms a button, a second one within ARM_MS starts it
    const [armed, setArmed] = useState<string | null>(null)
    const armTimer = useRef<number>(undefined)
    const tapToStart = (key: string, start: () => Promise<unknown>) => {
        if (armed !== key) {
            setArmed(key)
            clearTimeout(armTimer.current)
            armTimer.current = window.setTimeout(() => setArmed(null), ARM_MS)
            return
        }
        setArmed(null)
        if (!docked) {
            showToast(t('display.notOnBase'), false)
            return
        }
        withFeedback(start(), 'display.started', 'display.notStarted').then(() => getGen3State(robot.serial, robot.name)).catch(() => { })
    }
    const nav = getGen3NavigationMode()
    const startZone = (mapId: string, zoneId: string) => () => GEN3_COMMANDS.startCleaningZone(robot.serial, mapId, zoneId, mode, nav)
    const startMap = () => GEN3_COMMANDS.startCleaning(robot.serial, CleaningCategory.MAP, mode, nav)
    const command = (send: (serial: string) => Promise<unknown>) => () =>
        withFeedback(send(robot.serial), null, 'display.notSent').then(() => getGen3State(robot.serial, robot.name)).catch(() => { })

    // dim when idle on the base and nobody touched the screen for a while
    const [dimmed, setDimmed] = useState(false)
    const dimTimer = useRef<number>(undefined)
    const canDim = docked && !cleaningNow && !robot.error && !robot.alert
    const wake = () => {
        setDimmed(false)
        clearTimeout(dimTimer.current)
        if (canDim) dimTimer.current = window.setTimeout(() => setDimmed(true), DIM_AFTER_MS)
    }
    useEffect(() => { wake(); return () => clearTimeout(dimTimer.current) }, [canDim]) // eslint-disable-line react-hooks/exhaustive-deps

    // what it cleans right now
    const c = robot.cleaning
    let doing: string | null = null
    if (cleaningNow && c) {
        if (c.category === CleaningCategory.SPOT) doing = t('home.spot')
        else if (c.category === CleaningCategory.HOUSE) doing = t('home.house')
        else if (c.category === CleaningCategory.MAP) {
            const zone = c.boundary && c.mapId ? getCachedZones(robot.serial, c.mapId).find(z => z.id === c.boundary?.id) : undefined
            doing = c.boundary?.name || zone?.name || t('home.map')
        }
    }

    const run = lastRun?.run as RunWithExtras | undefined
    const runWhen = run && new Date(run.start_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })

    return (
        <div className={`${styles.display} ${dimmed ? styles.dimmed : ''}`} onPointerDown={wake}>
            <header className={styles.header}>
                <span className={styles.name}>{robot.name}</span>
                <span className={styles.state}>
                    {t(getRobotStateKey(robot))}
                    {doing && <span className={styles.doing}> · {doing}</span>}
                </span>
                <span className={styles.battery}>
                    <Battery percentage={robot.details?.charge} isCharging={robot.details?.isCharging} />
                </span>
                <span className={styles.clock}>{clock}</span>
            </header>

            <main className={styles.main}>
                <section className={styles.view}>
                    {cleaningNow && <LiveLidarView serial={robot.serial} onAvailable={setLidarShown} />}
                    {!(cleaningNow && lidarShown) && (lastRun
                        ? <div className={styles.runMap}>
                            <RunMap key={lastRun.id} mapId={lastRun.id} runId={lastRun.id} marker={mascot.src} focusRun coverage plan zones storedMapId={lastRun.run.persistent_map_id} startFlag />
                        </div>
                        : <img src={mascot.src} alt="" className={styles.mascot} />)}
                    {run && !(cleaningNow && lidarShown) && (
                        <div className={styles.runInfo}>
                            <span className={run.error ? styles.warn : styles.ok}>{run.error ? '⚠' : '✓'} {run.zone?.name ?? t('display.lastRun')} · {runWhen}</span>
                            <span>
                                {formatDuration(run.start_at, run.end_at)} · {formatArea(run.cleaned_area)}
                                {run.coverage?.percent != null && ` · ${Math.round(run.coverage.percent)} %`}
                            </span>
                        </div>
                    )}
                </section>

                <aside className={styles.side}>
                    {robot.error && (
                        <div className={`${styles.alert} ${styles.error}`}>
                            <MdError size={22} /> <span>{t(`robotErrorCode.${RobotType.NeatoGen3}.${robot.error}` as any)}</span>
                        </div>
                    )}
                    {robot.alert && (
                        <div className={`${styles.alert} ${styles.warning}`}>
                            <MdWarning size={22} /> <span>{t(`robotErrorCode.${RobotType.NeatoGen3}.${robot.alert}` as any)}</span>
                            <button onClick={command(GEN3_COMMANDS.dismissCurrentAlert)}>{t('home.dismissAlert')}</button>
                        </div>
                    )}

                    {cleaningNow ? (
                        <div className={styles.controls}>
                            {robot.availableCommands?.pause && (
                                <button className={styles.big} onClick={command(GEN3_COMMANDS.pauseCleaning)}><IoMdPause size={30} />{t('display.pause')}</button>
                            )}
                            {robot.availableCommands?.resume && (
                                <button className={styles.big} onClick={command(GEN3_COMMANDS.resumeCleaning)}><IoMdPlay size={30} />{t('display.resume')}</button>
                            )}
                            <button className={styles.big} disabled={!robot.availableCommands?.stop} onClick={command(GEN3_COMMANDS.stopCleaning)}><FaStop size={24} />{t('home.stop')}</button>
                            <button className={styles.big} disabled={!robot.availableCommands?.goToBase} onClick={command(GEN3_COMMANDS.sendToBase)}><TbHome size={30} />{t('display.toBase')}</button>
                        </div>
                    ) : (
                        <>
                            <div className={styles.zonesHead}>
                                <span>{docked ? t('display.startHint') : t('display.notOnBase')}</span>
                                <button className={styles.mode} onClick={toggleMode}>
                                    {mode === CleaningMode.ECO ? <TbLeaf size={18} /> : <FaFan size={16} />}
                                    {t(`modes.${GEN3_MODE_KEY[mode] ?? 'eco'}` as any)}
                                </button>
                            </div>
                            <div className={styles.zones}>
                                {enabledMaps.length > 0 && (
                                    <button className={`${styles.zone} ${styles.whole} ${armed === 'map' ? styles.armed : ''}`} disabled={!docked}
                                        onClick={() => tapToStart('map', startMap)}>
                                        {armed === 'map' ? t('display.tapAgain') : t('display.wholeMap')}
                                    </button>
                                )}
                                {zones.map(z => {
                                    const key = `${z.mapId}|${z.id}`
                                    return (
                                        <button key={key} className={`${styles.zone} ${armed === key ? styles.armed : ''}`} disabled={!docked}
                                            onClick={() => tapToStart(key, startZone(z.mapId, z.id))}>
                                            {armed === key ? t('display.tapAgain') : z.name}
                                        </button>
                                    )
                                })}
                            </div>
                            {!docked && robot.availableCommands?.goToBase && (
                                <button className={styles.big} onClick={command(GEN3_COMMANDS.sendToBase)}><TbHome size={30} />{t('display.toBase')}</button>
                            )}
                        </>
                    )}
                </aside>
            </main>
        </div>
    )
}
