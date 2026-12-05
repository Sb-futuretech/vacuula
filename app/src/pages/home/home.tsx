import styles from './home.module.scss'
import { useMascot } from '../../mascot'
import LastRun from './lastRun'
import { loadHomeView } from '../settings/homeview'
import { MdAutoAwesome, MdCleaningServices, MdError, MdMotionPhotosAuto, MdOutlineHealthAndSafety, MdWarning } from 'react-icons/md'
import { IoMdPause, IoMdPlay } from 'react-icons/io'
import { TbAdjustments, TbLeaf, TbHome } from 'react-icons/tb'
import { FaBell, FaFan, FaStop, FaLock } from 'react-icons/fa'
import { HiMap } from "react-icons/hi2";
import { CleaningCategory, CleaningMode, CleaningNavigationMode } from '../../types/neato/gen3/state'
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { TbSteeringWheel } from 'react-icons/tb'
import Drawer from '../../components/drawer/drawer'
import { FaGaugeHigh, FaHouse } from 'react-icons/fa6'
import { BiTargetLock } from "react-icons/bi";
import { useApp } from '../../context/useApp'
import LiveLidarView from '../../components/map/LiveLidarView'
import TimeAgo from 'react-timeago'
import { GEN3_COMMANDS } from '../../http/gen3'
import Input from '../../components/input/input'
import { Neato, RobotType } from '../../types'
import { GEN4_COMMANDS } from '../../http/gen4'
import { useRobot } from '../../context/useRobot'
import { getRobotStateKey } from '../../utils/state'
import { useTranslation } from 'react-i18next'
import { useTimeAgoFormatter } from '../../i18n/timeago'
import { useUnits } from '../../units'
import { useGetPromotedFloorplan } from '../../utils/floormaps'
import { Http } from '../../http'
import { showToast, withFeedback } from '../../components/toast/toast'
import Button from '../../components/button/button'
import type { NoGoLine, Zone } from '../../components/map/types'
import { prefetchRun, usePersistentMaps } from '../../loaders/resources'
import { fetchAllGen3Boundaries, gen3ZoneOptions, getCachedZones, splitZoneValue } from '../../loaders/gen3Boundaries'
import { isDocked, isGen4D10 } from '../../components/topbar/robotInfo'
import { GEN3_MODE_KEY, GEN3_NAV_KEY, gen3CleaningModeHelp, gen3NavigationHelp, getGen3CleaningMode, getGen3NavigationMode, getGen4CleaningMode, getGen4NavigationMode } from '../../utils/modes'


interface AlertCardProps {
    type?: ('error' | 'warning' | 'info') | Neato.Gen4.ErrorSeverity
    icon: React.ReactNode
    title: string
    sub?: string
    action?: string
    onClick?: () => void
    secondAction?: string // a quieter second button below the first
    onSecondClick?: () => void
    note?: string // a second line as it is (sub is a robot error code)
    visible?: boolean
    collapse?: boolean // when not visible, take no room instead of keeping it
    robotType: RobotType
}
function AlertCard({ type = 'error', icon, title, sub, action, onClick, secondAction, onSecondClick, note, visible = true, collapse, robotType }: AlertCardProps) {
    const { t } = useTranslation()
    return (
        <div className={`${styles.alertCard} ${styles[type]} ${secondAction ? styles.twoActions : ''}`} style={{ visibility: visible ? 'visible' : 'hidden', display: !visible && collapse ? 'none' : undefined }}>
            <div className={styles.alertIconWrap}>
                {icon}
            </div>
            <div className={styles.alertText}>
                <div className={styles.alertTitle}>{title}</div>
                {/* Unclear of what the type should be, so as any ok */}
                {sub && <div className={styles.alertSub}>{t(`robotErrorCode.${robotType}.${sub}` as any)}</div>}
                {note && <div className={styles.alertSub}>{note}</div>}
            </div>
            {secondAction
                ? <div className={styles.alertActions}>
                    {action && <button className={styles.alertAction} onClick={onClick}>{action}</button>}
                    <button className={`${styles.alertAction} ${styles.alertActionQuiet}`} onClick={onSecondClick}>{secondAction}</button>
                </div>
                : action && <button className={styles.alertAction} onClick={onClick}>{action}</button>}
        </div>
    )
}

// Progress of a multi-zone clean (server zone queue). Stays after the end until closed,
// so a zone the robot could not reach is not missed.
function ZoneQueueCard() {
    const { t } = useTranslation()
    const { robot } = useRobot()
    const { zoneQueue: q, setZoneQueue } = useApp()
    if (!q) return null

    // held after an error or a stop: the robot goes on by itself once helped, or Continue starts the zone again
    if (q.held && !q.done) {
        const progress = q.zones.map((_, i) => q.results[i] ? (q.results[i].alert ? '✕' : '✓') : i === q.index ? '‖' : '○').join(' ')
        const isError = q.held !== 'stopped' && q.held !== 'not_started'
        // a zone starts only from the base: off it, Continue would just be refused without a reason
        const offBase = !isDocked(robot)
        const note = offBase
            ? t(isError ? 'home.zoneQueue.heldHintOffBase' : 'home.zoneQueue.heldOffBase')
            : isError ? t('home.zoneQueue.heldHint') : t(q.held === 'stopped' ? 'home.zoneQueue.heldStopped' : 'home.zoneQueue.heldNotStarted')
        return (
            <AlertCard
                type='warning'
                icon={<IoMdPause size={17} />}
                title={`${progress}   ${t('home.zoneQueue.held', { index: q.index + 1, total: q.total, name: q.zones[q.index]?.name })}`}
                sub={isError ? q.held : undefined}
                note={note}
                robotType={RobotType.NeatoGen3}
                action={t('home.zoneQueue.continue')}
                onClick={() => offBase
                    ? showToast(t('home.zoneQueue.notOnBase'), false)
                    : withFeedback(Http.resumeZoneQueue(robot.serial), null, 'home.zoneQueue.notContinued')}
                secondAction={t('home.zoneQueue.discard')}
                onSecondClick={() => Http.cancelZoneQueue(robot.serial)}
            />
        )
    }

    const failed = q.results.filter(r => r.alert)
    // ✓ done, ✕ done with an alert, ● running, ○ to come, – skipped
    const progress = q.zones.map((_, i) =>
        q.results[i] ? (q.results[i].alert ? '✕' : '✓') : i === q.index && !q.done ? '●' : q.skipped ? '–' : '○').join(' ')
    const title = q.done
        ? (failed.length ? t('home.zoneQueue.notCleaned', { names: failed.map(r => r.name).join(', ') })
            : q.skipped ? t('home.zoneQueue.doneSkipped', { count: q.results.length, total: q.total })
            : t('home.zoneQueue.done', { total: q.total }))
        : q.skipped ? t('home.zoneQueue.runningSkipped', { name: q.zones[q.index]?.name })
        : t(q.waiting ? 'home.zoneQueue.next' : 'home.zoneQueue.running', { index: q.index + 1, total: q.total, name: q.zones[q.index]?.name })

    return (
        <AlertCard
            type={failed.length ? 'warning' : 'info'}
            icon={failed.length ? <MdWarning size={17} /> : <MdCleaningServices size={17} />}
            title={`${progress}   ${title}`}
            sub={failed.at(-1)?.alert ?? undefined}
            robotType={RobotType.NeatoGen3}
            action={q.done ? t('common.ok') : q.skipped ? undefined : t('home.zoneQueue.skip')}
            onClick={() => q.done ? setZoneQueue(null) : Http.cancelZoneQueue(robot.serial)}
        />
    )
}

function Gen4AlertCards({ errors }: { errors: Neato.Gen4.Error[] }) {
    const { t } = useTranslation()
    return (
        <>
            {errors.map((error, i) =>
                <AlertCard
                    key={i}
                    visible={true}
                    type={error.severity}
                    icon={<MdError size={17} />}
                    // TODO: how to type this in a nice way ?
                    title={t('home.error.' + error.severity as any)}
                    sub={error.code}
                    robotType={RobotType.NeatoGen4}
                />
            )}
        </>
    )
}

function CtrlBtn({ icon, label, selection, disabled, onClick }: { icon: React.ReactNode, label?: string, selection: string, disabled?: boolean, onClick?: () => void }) {
    return (
        <button className={`${styles.ctrlBtn} ${disabled ? styles.disabled : ''}`} onClick={onClick} aria-label={selection} disabled={disabled}>
            {icon}
            <div className={styles.ctrlText}>
                <span className={styles.ctrlLabel}>{label}</span>
                <span className={styles.ctrlSelection}>{selection}</span>
            </div>
        </button>
    )
}

// How long the "locate" bell icon keeps animating. The Neato Gen4 firmware
// queues the find-me sound 5 times back-to-back (2.46 s file + <=0.1 s polling
// between repeats), so 5 x 2.5 s. Must match `.bellIcon` in home.module.scss
// (animation duration x iteration count) or the class is removed mid-swing.
const BELL_MS = 5 * 2500;

// ── Page ──────────────────────────────────────────────────────────────────────
// Gen3 cleaning options shown in the Home picker sheets (names and help: utils/modes)
const NAV_OPTIONS = [CleaningNavigationMode.NORMAL, CleaningNavigationMode.EXTRA_CARE, CleaningNavigationMode.DEEP]
const CLEAN_OPTIONS = [CleaningMode.ECO, CleaningMode.NORMAL]
const navIconFor = (v: CleaningNavigationMode, size = 22) =>
    v === CleaningNavigationMode.EXTRA_CARE ? <MdOutlineHealthAndSafety color='var(--warn)' size={size} /> :
        v === CleaningNavigationMode.DEEP ? <MdAutoAwesome color='var(--violet)' size={size} /> :
            <MdCleaningServices color='var(--accent)' size={size} />
const cleanIconFor = (v: CleaningMode, size = 22) =>
    v === CleaningMode.NORMAL ? <FaFan size={size} color='orange' /> : <TbLeaf size={size} color='lime' />
const navName = (v: CleaningNavigationMode) => `modes.${GEN3_NAV_KEY[v] ?? 'normal'}`
const cleanName = (v: CleaningMode) => `modes.${GEN3_MODE_KEY[v] ?? 'eco'}`

export default function Home() {
    const { lastHeartbeat, getGen3State } = useApp()
    const { robot } = useRobot();
    const { t } = useTranslation()
    const navigate = useNavigate()
    const timeAgoFormatter = useTimeAgoFormatter()
    const { formatLength } = useUnits()
    const { mascot } = useMascot()

    // settings: the last cleaning's map instead of the mascot (gen3); reloaded when the robot's state changes
    const showLastRun = loadHomeView() === 'lastRun' && robot.type === RobotType.NeatoGen3
    // gen3 while it cleans: what its lidar sees, in place of the last run or the mascot (once there is some)
    const cleaningNow = robot.type === RobotType.NeatoGen3
        && (robot.state === Neato.Gen3.RobotState.BUSY || robot.state === Neato.Gen3.RobotState.PAUSED)
    const [lidarShown, setLidarShown] = useState(false)
    const showLidar = cleaningNow && lidarShown
    const [recentCleanings, setRecentCleanings] = useState<Neato.Gen3.CleaningRun[]>([])
    const [runIndex, setRunIndex] = useState(0) // 0 = the newest
    useEffect(() => {
        if (!showLastRun) return
        Http.getCleanings(robot.serial).then(res => {
            const runs = [...res.data as Neato.Gen3.CleaningRun[]]
                .sort((a, b) => b.run.start_at.localeCompare(a.run.start_at))
                .slice(0, 20)
            // a new run jumps back to the newest; otherwise keep the one being looked at
            setRecentCleanings(prev => {
                if (prev[0]?.id !== runs[0]?.id) setRunIndex(0)
                return runs
            })
        })
    }, [showLastRun, robot.serial, robot.state])
    const lastCleaning = recentCleanings[Math.min(runIndex, recentCleanings.length - 1)]
    // the runs next to the shown one are loaded ahead: swiping to them shows them at once
    useEffect(() => {
        if (!showLastRun) return
        for (const i of [runIndex + 1, runIndex + 2, runIndex - 1]) {
            const run = recentCleanings[i]
            if (run) prefetchRun(robot.serial, run.id)
        }
    }, [showLastRun, runIndex, recentCleanings, robot.serial])
    const [categoryDrawerOpen, setCategoryDrawerOpen] = useState(false)
    // house cleaning started off the base: the D7 can't recharge on the way and only returns to where it started
    const [offBaseConfirmOpen, setOffBaseConfirmOpen] = useState(false)
    const [cleaningDrawerOpen, setCleaningDrawerOpen] = useState(false)

    // TODO: make functions of this to fetch easily etc
    const [gen3__cleaningMode, gen3__setCleaningMode] = useState<CleaningMode>(getGen3CleaningMode())
    const [gen3__navigationMode, gen3__setNavigationMode] = useState<CleaningNavigationMode>(getGen3NavigationMode())
    const [gen3__cleaningCategory, gen3__setCleaningCategory] = useState<CleaningCategory>(isDocked(robot) ? CleaningCategory.MAP : CleaningCategory.HOUSE)

    const [gen4__cleaningMode, gen4__setCleaningMode] = useState<Neato.Gen4.CleaningMode>(getGen4CleaningMode())
    const [gen4__navigationMode, gen4__setNavigationMode] = useState<Neato.Gen4.CleaningNavigationMode>(getGen4NavigationMode())

    useEffect(() => {
        localStorage.setItem('vacuula.gen3.cleaningMode', gen3__cleaningMode.toString())
        localStorage.setItem('vacuula.gen3.navigationMode', gen3__navigationMode.toString())
        localStorage.setItem('vacuula.gen4.cleaningMode', gen4__cleaningMode.toString())
        localStorage.setItem('vacuula.gen4.navigationMode', gen4__navigationMode.toString())
    }, [gen3__cleaningMode, gen3__navigationMode, gen4__cleaningMode, gen4__navigationMode])

    const [spotHeight, setSpotHeight] = useState(200)
    const [spotWidth, setSpotWidth] = useState(200)
    const [bellAnimating, setBellAnimating] = useState(false)

    const getPromotedFloorplan = useGetPromotedFloorplan()
    const [promotedFloorplan, setPromotedFloorplan] =
        useState<Neato.Gen4.Floorplan>()
    useEffect(() => {
        getPromotedFloorplan().then(setPromotedFloorplan)
    }, [getPromotedFloorplan])

    const [boundaries, setBoundaries] = useState<(NoGoLine | Zone)[]>([])
    useEffect(() => {
        if (!promotedFloorplan) return
        Http.getBoundaries(robot.serial, promotedFloorplan.id).then(res => setBoundaries(res.data))
    }, [promotedFloorplan])

    const { data: persistentMaps } = usePersistentMaps()

    useEffect(() => {
        if (robot.type !== RobotType.NeatoGen3 || !persistentMaps) return
        fetchAllGen3Boundaries(robot.serial, persistentMaps)
    }, [robot.serial, persistentMaps])

    const [selectedZones, setSelectedZones] = useState<string[]>([])
    const [nogoEnabled, setNogoEnabled] = useState<boolean>(true)

    const zoneOptions = gen3ZoneOptions(robot.serial, persistentMaps)

    if (!isDocked(robot) && gen3__cleaningCategory === CleaningCategory.MAP ) gen3__setCleaningCategory(CleaningCategory.HOUSE)

    // a gen3 spot clean always runs Eco with normal navigation, whatever is sent (checked on a D7):
    // show that and keep the chosen settings for house / map cleaning
    const spotFixed = robot.type === RobotType.NeatoGen3 && gen3__cleaningCategory === CleaningCategory.SPOT
    const shownMode = spotFixed ? CleaningMode.ECO : gen3__cleaningMode
    const shownNavigation = spotFixed ? CleaningNavigationMode.NORMAL : gen3__navigationMode

    // gen3: what the robot is cleaning right now (zone or map, mode, navigation), next to the state
    const cleaningInfo = (() => {
        if (robot.type !== RobotType.NeatoGen3 || !robot.cleaning) return null
        if (robot.state !== Neato.Gen3.RobotState.BUSY && robot.state !== Neato.Gen3.RobotState.PAUSED) return null
        const A = Neato.Gen3.RobotAction
        if (![A.HOUSE_CLEANING, A.SPOT_CLEANING, A.MAP_CLEANING, A.SUSPENDED_CLEANING].includes(robot.action)) return null
        const c = robot.cleaning
        let where: string
        if (c.category === CleaningCategory.SPOT) where = t('home.spot')
        else if (c.category === CleaningCategory.HOUSE) where = t('home.house')
        else if (c.category === CleaningCategory.MAP) {
            const zone = c.boundary && c.mapId ? getCachedZones(robot.serial, c.mapId).find(z => z.id === c.boundary?.id) : undefined
            where = c.boundary?.name || zone?.name || persistentMaps?.find(m => m.id === c.mapId)?.name || t('home.map')
        } else return null
        const parts = [where, t(c.mode === CleaningMode.ECO ? 'modes.eco' : 'modes.normal')]
        if (c.navigationMode === CleaningNavigationMode.EXTRA_CARE) parts.push(t('modes.extraCare'))
        if (c.navigationMode === CleaningNavigationMode.DEEP) parts.push(t('modes.deep'))
        return parts.join(' · ')
    })()

    // one option in the cleaning sheet; blockedReason: why it can't be picked now
    const pickRow = (value: number, icon: ReactNode, label: string, help: string, sel: boolean, blockedReason: 'home.cleaningReasonEco' | 'home.cleaningReasonDeep' | null, onClick: () => void) => (
        <button key={value} disabled={!!blockedReason}
            className={`${styles.pickRow} ${sel ? styles.pickSel : ''} ${blockedReason ? styles.pickBlocked : ''}`}
            onClick={onClick}>
            <span className={styles.pickIcon}>{icon}</span>
            <span className={styles.pickText}>
                <span className={styles.pickName}>{t(label as any)}{sel && <span className={styles.pickCheck}>✓</span>}</span>
                <span className={styles.pickDesc}>{t(help as any)}</span>
                {blockedReason && <span className={styles.pickReason}><FaLock size={11} /> {t(blockedReason)}</span>}
            </span>
        </button>
    )

    return (
        <div className={styles.home}>

            {/* ── Alerts ── */}
            <div className={styles.alerts}>
                {robot.type === RobotType.NeatoGen4 && robot.errors && <Gen4AlertCards errors={robot.errors} />}

                {robot.type === RobotType.NeatoGen3 && (
                    <>
                        <ZoneQueueCard />
                        <AlertCard
                            visible={!!robot.error}
                            collapse={showLastRun}
                            type="error"
                            icon={<MdError size={17} />}
                            title="error"
                            sub={robot.error}
                            robotType={RobotType.NeatoGen3}
                        />
                        <AlertCard
                            visible={!!robot.alert}
                            collapse={showLastRun}
                            type="warning"
                            icon={<MdWarning size={17} />}
                            title="alert"
                            sub={robot.alert}
                            robotType={RobotType.NeatoGen3}
                            action={t('home.dismissAlert')}
                            onClick={() => {
                                GEN3_COMMANDS.dismissCurrentAlert(robot.serial).then((data) => {
                                    // TODO: type and so!
                                    if (data.data.result === 'ok') getGen3State(robot.serial, robot.name)
                                })
                            }}
                        />
                    </>
                )}
            </div>

            {/* ── Mascot + ring ── */}
            <div className={`${styles.mascotZone} ${showLidar || (showLastRun && lastCleaning) ? styles.withMap : ''}`}>
                {cleaningNow && <LiveLidarView serial={robot.serial} onAvailable={setLidarShown} />}
                {showLidar ? null : showLastRun && lastCleaning ? (
                    <LastRun
                        cleaning={lastCleaning}
                        marker={mascot.src}
                        onOlder={runIndex < recentCleanings.length - 1 ? () => setRunIndex(i => i + 1) : undefined}
                        onNewer={runIndex > 0 ? () => setRunIndex(i => i - 1) : undefined}
                    />
                ) : (
                    <div className={styles.statusRing}>
                        {/* <RingProgress pct={75} /> */}
                        <img src={mascot.src} alt={t('home.logoAlt')} className={styles.robotImage} />
                    </div>
                )}
                <div className={styles.statusBadge}>
                    {/* <span className={styles.pulseDot} /> */}
                    <span className={styles.statusLabel}>
                        {t(getRobotStateKey(robot))}
                    </span>
                    {cleaningInfo && <span className={styles.statusDetail}>{cleaningInfo}</span>}
                    <hr />
                    <span className={styles.timeAgo}>
                        {lastHeartbeat ? <TimeAgo date={lastHeartbeat} formatter={timeAgoFormatter} /> : t('common.notAvailable')}
                    </span>
                    {/* <span className={styles.statusLabel}>Offline</span> */}
                </div>
            </div>

            {/* ── Stats ── */}
            {/* <div className={styles.statsRow}>
                <div className={styles.statCard}>
                    <div className={styles.statValue}>48<span className={styles.statUnit}>m²</span></div>
                    <div className={styles.statLabel}>Last coverage</div>
                </div>
                <div className={styles.statCard}>
                    <div className={styles.statValue}>15<span className={styles.statUnit}>min</span></div>
                    <div className={styles.statLabel}>Last run time</div>
                </div>
                <div className={styles.statCard}>
                    <div className={styles.statValue}>23<span className={styles.statUnit}>min</span></div>
                    <div className={styles.statLabel}>Avg. run time</div>
                </div>
            </div> */}

            {/* ── Controls ── */}
            <div className={styles.buttons}>
                <div className={styles.ctrlRow}>
                    <CtrlBtn
                        icon={<FaBell size={22} className={bellAnimating ? styles.bellIcon : ''} />}
                        selection={t('home.locate')}
                        label={t('home.btnExplain.locate')}
                        onClick={() => {
                            setBellAnimating(true);
                            (robot.type === RobotType.NeatoGen3 ? GEN3_COMMANDS : GEN4_COMMANDS).findMe(robot.serial);
                            // Reset animation after all 5 swings complete
                            setTimeout(() => setBellAnimating(false), BELL_MS)
                        }}
                    />

                    {robot.type === RobotType.NeatoGen3 && (
                        <CtrlBtn
                            icon={<TbSteeringWheel size={22} />}
                            selection={t('home.drive')}
                            label={t('home.btnExplain.drive')}
                            disabled={!robot.availableCommands?.start}
                            onClick={() => navigate('/drive')}
                        />
                    )}

                    {/* mode and cleaning together decide how the next run goes */}
                    <div className={styles.ctrlGroup}>
                        <span className={styles.ctrlGroupLabel}>{t('home.nextRun')}</span>
                        <CtrlBtn icon={
                            gen3__cleaningCategory === CleaningCategory.HOUSE ? <FaHouse size={22} /> :
                                gen3__cleaningCategory === CleaningCategory.SPOT ? <BiTargetLock size={22} /> :
                                    gen3__cleaningCategory === CleaningCategory.MAP ? <HiMap size={22} /> : <TbAdjustments size={22} />
                        } onClick={() => setCategoryDrawerOpen(true)} selection={
                            gen3__cleaningCategory === CleaningCategory.HOUSE ? t('home.house') :
                                gen3__cleaningCategory === CleaningCategory.SPOT ? t('home.spot') :
                                    gen3__cleaningCategory === CleaningCategory.MAP ? t('home.map') : '...'
                        } label={t('home.btnExplain.mode')} />


                        {robot.type === RobotType.NeatoGen3 && (
                            <>
                                <CtrlBtn label={t('home.btnExplain.cleaning')} disabled={spotFixed}
                                    icon={<span style={{ display: 'flex', gap: '2px' }}>{cleanIconFor(shownMode, 18)}{navIconFor(shownNavigation, 18)}</span>}
                                    selection={`${t(cleanName(shownMode) as any)} · ${t(navName(shownNavigation) as any)}`}
                                    onClick={() => setCleaningDrawerOpen(true)} />
                            </>
                        )}

                        {robot.type === RobotType.NeatoGen4 && (
                            <>
                                {gen4__navigationMode === Neato.Gen4.CleaningNavigationMode.NORMAL && (<CtrlBtn label={t('home.btnExplain.navigation')} icon={<MdCleaningServices color='var(--accent)' size={22} />} onClick={() => gen4__setNavigationMode(Neato.Gen4.CleaningNavigationMode.GENTLE)} selection={t('modes.normal')} />)}
                                {gen4__navigationMode === Neato.Gen4.CleaningNavigationMode.GENTLE && (<CtrlBtn label={t('home.btnExplain.navigation')} icon={<MdOutlineHealthAndSafety color='var(--warn)' size={22} />} onClick={() => gen4__setNavigationMode(Neato.Gen4.CleaningNavigationMode.NORMAL)} selection={t('modes.gentle')} />)}

                                {/* TODO: verify hardware in other gen4 robots, read more at the "isGen4D10" func */}
                                {gen4__cleaningMode === Neato.Gen4.CleaningMode.ECO && (<CtrlBtn label={t('home.btnExplain.cleaning')} icon={<TbLeaf size={22} color='lime' />} onClick={() => gen4__setCleaningMode(Neato.Gen4.CleaningMode.TURBO)} selection={t('modes.eco')} />)}
                                {gen4__cleaningMode === Neato.Gen4.CleaningMode.TURBO && (<CtrlBtn label={t('home.btnExplain.cleaning')} icon={<FaFan size={22} color='orange' />} onClick={() => gen4__setCleaningMode(isGen4D10(robot) ? Neato.Gen4.CleaningMode.MAX : Neato.Gen4.CleaningMode.ECO)} selection={t('modes.turbo')} />)}
                                {isGen4D10(robot) && (
                                    <>
                                        {gen4__cleaningMode === Neato.Gen4.CleaningMode.MAX && (<CtrlBtn label={t('home.btnExplain.cleaning')} icon={<FaGaugeHigh size={22} color='orange' />} onClick={() => gen4__setCleaningMode(Neato.Gen4.CleaningMode.AUTO)} selection={t('modes.max')} />)}
                                        {gen4__cleaningMode === Neato.Gen4.CleaningMode.AUTO && (<CtrlBtn label={t('home.btnExplain.cleaning')} icon={<MdMotionPhotosAuto size={22} color='purple' />} onClick={() => gen4__setCleaningMode(Neato.Gen4.CleaningMode.ECO)} selection={t('modes.auto')} />)}
                                    </>
                                )}
                            </>
                        )}
                    </div>

                </div>

                <div className={styles.actionRow}>
                    <CtrlBtn disabled={
                        robot.type === RobotType.NeatoGen3 ? !robot.availableCommands.stop :
                            robot.type === RobotType.NeatoGen4 ? !robot.availableCommands.cancel : true
                    } icon={<FaStop size={22} />} selection={t('home.stop')} onClick={() => {
                        (robot.type === RobotType.NeatoGen3 ? GEN3_COMMANDS : GEN4_COMMANDS).stopCleaning(robot.serial);
                    }} />


                    {robot.availableCommands.pause ? (
                        <button className={`${styles.start} ${!robot.availableCommands.pause ? styles.disabled : ''}`} aria-label={t('home.pauseCleaning')} onClick={() => {
                            (robot.type === RobotType.NeatoGen3 ? GEN3_COMMANDS : GEN4_COMMANDS).pauseCleaning(robot.serial);
                        }}>
                            <IoMdPause size={34} />
                        </button>

                    ) :

                        robot.availableCommands?.resume ? (
                            <button className={`${styles.start} ${!robot.availableCommands?.resume ? styles.disabled : ''}`} aria-label={t('home.resumeCleaning')} onClick={() => {
                                (robot.type === RobotType.NeatoGen3 ? GEN3_COMMANDS : GEN4_COMMANDS).resumeCleaning(robot.serial)
                            }}>
                                <IoMdPlay size={34} />
                            </button>
                        ) : (
                            <button className={`${styles.start} ${!robot.availableCommands?.start ? styles.disabled : ''}`} aria-label={t('home.startCleaning')} onClick={async () => {

                                // GEN3
                                if (robot.type === RobotType.NeatoGen3) {
                                    if (gen3__cleaningCategory === CleaningCategory.SPOT) {
                                        GEN3_COMMANDS.startCleaningSpot(robot.serial, spotHeight, spotWidth, shownMode, shownNavigation)
                                        return;
                                    }

                                    let cat = gen3__cleaningCategory;
                                    if (
                                        gen3__cleaningCategory === CleaningCategory.MAP
                                        && (persistentMaps ?? []).filter(m => 'enabled' in m && m.enabled).length === 0
                                    ) cat = CleaningCategory.HOUSE; // fallback to house if no maps exist

                                    if (cat === CleaningCategory.MAP && selectedZones.length === 1 && isDocked(robot)) {
                                        const [mapId, zoneId] = splitZoneValue(selectedZones[0])
                                        GEN3_COMMANDS.startCleaningZone(robot.serial, mapId, zoneId, gen3__cleaningMode, gen3__navigationMode)
                                        return
                                    }
                                    // several zones: cleaned in the order they were tapped
                                    if (cat === CleaningCategory.MAP && selectedZones.length > 1 && isDocked(robot)) {
                                        const zones = selectedZones.map(z => {
                                            const [mapId, boundaryId] = splitZoneValue(z)
                                            return { mapId, boundaryId, name: zoneOptions.find(o => o.value === z)?.label }
                                        })
                                        GEN3_COMMANDS.startCleaningZones(robot.serial, zones, gen3__cleaningMode, gen3__navigationMode)
                                        return
                                    }
                                    if (cat === CleaningCategory.HOUSE && !isDocked(robot)) {
                                        setOffBaseConfirmOpen(true)
                                        return
                                    }
                                    GEN3_COMMANDS.startCleaning(robot.serial, cat, gen3__cleaningMode, gen3__navigationMode)



                                    // GEN4
                                } else if (robot.type === RobotType.NeatoGen4) {
                                    // stuff is technically for gen3, but will piggyback of it for now, later make its own separate things? TODO
                                    if (gen3__cleaningCategory === CleaningCategory.HOUSE || !promotedFloorplan) {
                                        GEN4_COMMANDS.startCleaning(robot.serial, gen4__cleaningMode, gen4__navigationMode)
                                        return
                                    }

                                    GEN4_COMMANDS.startCleaning(robot.serial, gen4__cleaningMode, gen4__navigationMode, promotedFloorplan?.id, nogoEnabled, selectedZones)
                                }
                            }}>
                                <IoMdPlay size={34} />
                            </button>
                        )
                    }

                    {/* if pause is possible, show the send to base, if gotobase is possible, also show the ctrlbtn */}
                    <CtrlBtn
                        disabled={
                            !robot.availableCommands.pause &&
                            !(
                                robot.type === RobotType.NeatoGen3
                                    ? robot.availableCommands.goToBase
                                    : robot.type === RobotType.NeatoGen4
                                        ? robot.availableCommands.return_to_base
                                        : false
                            )
                        }
                        icon={<TbHome size={22} />}
                        selection={t('home.base')}
                        onClick={() => {
                            if (robot.availableCommands.pause) {
                                (robot.type === RobotType.NeatoGen3 ? GEN3_COMMANDS : GEN4_COMMANDS).pauseCleaning(robot.serial).then(() => {
                                    setTimeout(() => {
                                        (robot.type === RobotType.NeatoGen3 ? GEN3_COMMANDS : GEN4_COMMANDS).sendToBase(robot.serial);
                                    }, 3500) // pulled my my arsle, more trial and error needed here! TODO: flag based actions, not in initial release however
                                })
                            } else (robot.type === RobotType.NeatoGen3 ? GEN3_COMMANDS : GEN4_COMMANDS).sendToBase(robot.serial);
                        }} />
                </div>



            </div>

            <Drawer open={categoryDrawerOpen} handle={false} onOpenChange={(open) => setCategoryDrawerOpen(open)} title={t('home.selectMode')}>
                <div className={styles.drawerContent}>
                    {/* Category Selection */}

                    <Input
                        type="select"
                        label={t('common.mode')}
                        options={[
                            ...(isDocked(robot) ? [{ value: CleaningCategory.MAP, label: t('home.map') }] : []),
                            { value: CleaningCategory.HOUSE, label: t('home.house') },
                            // once again here, we just piggyback off gen3 cleaning category for now, later make its own separate thing! TODO
                            ...(robot.type === RobotType.NeatoGen3 ? [{ value: CleaningCategory.SPOT, label: t('home.spot') }] : []),
                        ]}
                        value={gen3__cleaningCategory}
                        onChange={(value) => gen3__setCleaningCategory(value)}
                        extraInfo={
                            gen3__cleaningCategory === CleaningCategory.MAP ? t('home.modeMapInfo') :
                                gen3__cleaningCategory === CleaningCategory.HOUSE ? t('home.modeHouseInfo') :
                                    gen3__cleaningCategory === CleaningCategory.SPOT ? t('home.modeSpotInfo') : ''
                        }
                    />


                    {/* Map Settings */}
                    {gen3__cleaningCategory === CleaningCategory.MAP && isDocked(robot) && (
                        <>
                            {promotedFloorplan && boundaries.length > 0 && (
                                <>
                                    <Input
                                        type="switch"
                                        label={t('schedule.useNogoLayer')}
                                        value={nogoEnabled}
                                        onChange={setNogoEnabled}
                                    />
                                    {boundaries.filter(b => b.type === 'polygon' && b.function === 'cleaning').length > 0 && (
                                        <>
                                            <Input
                                                type="multi-select"
                                                label={t('schedule.selectZones')}
                                                extraInfo={t('schedule.selectZonesHelp')}
                                                options={boundaries.filter(b => b.type === 'polygon' && b.function === 'cleaning').map(b => ({ value: b.id, label: b.name }))}
                                                value={selectedZones}
                                                onChange={setSelectedZones}
                                            />
                                        </>
                                    )}
                                </>
                            )}

                            {robot.type === RobotType.NeatoGen3 && zoneOptions.length > 0 && (
                                <Input
                                    type="multi-select"
                                    label={t('schedule.selectZones')}
                                    extraInfo={t('schedule.selectZonesHelp')}
                                    options={zoneOptions}
                                    value={selectedZones}
                                    onChange={setSelectedZones}
                                />
                            )}
                        </>
                    )}


                    {/* Spot Settings */}
                    {gen3__cleaningCategory === CleaningCategory.SPOT && (
                        <div className={styles.spotSettings}>
                            {/* Height Slider */}
                            <div className={styles.sliderSection}>
                                <div className={styles.sliderLabel}>
                                    {t('home.height')}: <span className={styles.sliderValue}>{formatLength(spotHeight)}</span>
                                </div>
                                <input
                                    type="range"
                                    min="100"
                                    max="400"
                                    value={spotHeight}
                                    onChange={(e) => setSpotHeight(Number(e.target.value))}
                                    className={styles.sliderInput}
                                />
                            </div>

                            {/* Width Slider */}
                            <div className={styles.sliderSection}>
                                <div className={styles.sliderLabel}>
                                    {t('home.width')}: <span className={styles.sliderValue}>{formatLength(spotWidth)}</span>
                                </div>
                                <input
                                    type="range"
                                    min="100"
                                    max="400"
                                    value={spotWidth}
                                    onChange={(e) => setSpotWidth(Number(e.target.value))}
                                    className={styles.sliderInput}
                                />
                            </div>
                            {/* the D7 cleans the area in front of it, not around it (measured 2026-11-22) */}
                            <p className={styles.spotHint}>{t('home.spotHint')}</p>
                        </div>
                    )}

                    {/* OK Button */}
                    <button className={styles.okButton} onClick={() => setCategoryDrawerOpen(false)}>
                        {t('common.ok')}
                    </button>
                </div>
                
                { !isDocked(robot) && (
                    <span style={{ width: '90%', display: 'flex', margin: 'auto auto 0 auto', paddingTop: '1rem', opacity: 0.5, textAlign: 'center', fontSize: '1.3rem' }}>
                        {t('home.mapModeHint')}
                    </span>
                )}

            </Drawer>

            <Drawer open={offBaseConfirmOpen} handle={false} onOpenChange={setOffBaseConfirmOpen} title={t('home.offBase.title')}
                footer={<div className={styles.confirmActions}>
                    <Button text={t('common.cancel')} style='fail' onClick={() => setOffBaseConfirmOpen(false)} />
                    <Button text={t('home.offBase.start')} style='success' onClick={() => {
                        setOffBaseConfirmOpen(false)
                        GEN3_COMMANDS.startCleaning(robot.serial, CleaningCategory.HOUSE, gen3__cleaningMode, gen3__navigationMode)
                    }} />
                </div>}>
                <p className={styles.confirmText}>{t('home.offBase.text')}</p>
            </Drawer>

            <Drawer open={cleaningDrawerOpen} handle={false} onOpenChange={setCleaningDrawerOpen} title={t('home.btnExplain.cleaning')}>
                <div className={styles.drawerContent}>
                    <div className={styles.pickSection}>{t('home.cleaningSuction')}</div>
                    {/* Gen3 rejects Deep together with Eco: block Eco while Deep is on, don't flip silently */}
                    {CLEAN_OPTIONS.map(v => pickRow(v, cleanIconFor(v), cleanName(v), gen3CleaningModeHelp(v), gen3__cleaningMode === v,
                        v === CleaningMode.ECO && gen3__navigationMode === CleaningNavigationMode.DEEP ? 'home.cleaningReasonEco' : null,
                        () => gen3__setCleaningMode(v)))}

                    <div className={styles.pickSection}>{t('schedule.navigation')}</div>
                    {/* Deep needs full suction: block Deep while Eco is on */}
                    {NAV_OPTIONS.map(v => pickRow(v, navIconFor(v), navName(v), gen3NavigationHelp(v), gen3__navigationMode === v,
                        v === CleaningNavigationMode.DEEP && gen3__cleaningMode === CleaningMode.ECO ? 'home.cleaningReasonDeep' : null,
                        () => gen3__setNavigationMode(v)))}

                    <button className={styles.okButton} onClick={() => setCleaningDrawerOpen(false)}>{t('common.ok')}</button>
                </div>
            </Drawer>

        </div>
    )
}
