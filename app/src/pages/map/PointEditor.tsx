import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FaArrowDown, FaArrowLeft, FaArrowRight, FaArrowUp } from 'react-icons/fa'
import styles from './map.module.scss'
import type { Point } from '../../components/map/types'

interface PointEditorProps {
    index: number
    point: Point
    previous: Point | null // the point before it on the line, for the distance shown
    mapSize: { width: number, height: number }
    mmPerPixel: number
    onChange: (point: Point) => void
    onNudge: (arrow: [number, number], mm: number) => void // a direction on screen, map y downwards
    onDelete: () => void
    onDone: () => void
}

const STEPS_CM = [1, 5, 10]
// holding an arrow repeats it: first after this long, then every REPEAT_MS
const REPEAT_DELAY_MS = 400
const REPEAT_MS = 90

// The selected point's position in cm from the map's top-left corner (as on the rulers), editable;
// arrows move it a step on screen (the map may be turned). On the map the point can be dragged.
export default function PointEditor({ index, point, previous, mapSize, mmPerPixel, onChange, onNudge, onDelete, onDone }: PointEditorProps) {
    const { t } = useTranslation()
    const mapMm = { x: mapSize.width * mmPerPixel, y: mapSize.height * mmPerPixel }
    const xCm = Math.round(point[0] * mapMm.x / 10)
    const yCm = Math.round(point[1] * mapMm.y / 10)
    const [stepCm, setStepCm] = useState(STEPS_CM[0])

    // drafts so a half-typed value (empty, "-") does not snap back; follow the point when it moves
    const [draftX, setDraftX] = useState(String(xCm))
    const [draftY, setDraftY] = useState(String(yCm))
    useEffect(() => setDraftX(String(xCm)), [xCm, index])
    useEffect(() => setDraftY(String(yCm)), [yCm, index])

    const commit = (axis: 'x' | 'y', value: string) => {
        axis === 'x' ? setDraftX(value) : setDraftY(value)
        const cm = Number(value)
        if (value.trim() === '' || !Number.isFinite(cm)) return
        const max = axis === 'x' ? mapMm.x : mapMm.y
        const frac = Math.min(max, Math.max(0, cm * 10)) / max
        onChange(axis === 'x' ? [frac, point[1]] : [point[0], frac])
    }

    // press: one step at once, then repeated while held; the latest onNudge is used on every repeat
    const nudgeRef = useRef(onNudge)
    nudgeRef.current = onNudge
    const timer = useRef<{ delay?: number, repeat?: number }>({})
    const stopRepeat = () => {
        window.clearTimeout(timer.current.delay)
        window.clearInterval(timer.current.repeat)
        timer.current = {}
    }
    useEffect(() => stopRepeat, [])
    const press = (arrow: [number, number]) => (e: React.PointerEvent) => {
        e.preventDefault()
        stopRepeat()
        const step = () => nudgeRef.current(arrow, stepCm * 10)
        step()
        timer.current.delay = window.setTimeout(() => {
            timer.current.repeat = window.setInterval(step, REPEAT_MS)
        }, REPEAT_DELAY_MS)
    }
    const arrowButton = (arrow: [number, number], label: string, icon: React.ReactNode, area: string) => (
        <button type="button" className={styles.pointArrow} style={{ gridArea: area }} aria-label={label}
            onPointerDown={press(arrow)} onPointerUp={stopRepeat} onPointerLeave={stopRepeat} onPointerCancel={stopRepeat}
            onContextMenu={e => e.preventDefault()}>
            {icon}
        </button>
    )

    const fromPrevCm = previous && Math.round(Math.hypot(
        (point[0] - previous[0]) * mapMm.x, (point[1] - previous[1]) * mapMm.y) / 10)

    return (
        <div className={styles.pointEditor}>
            <div className={styles.pointEditorTitle}>{t('map.pointTitle', { n: index + 1 })}</div>
            <div className={styles.pointEditorBody}>
            <div className={styles.pointEditorMove}>
                <div className={styles.pointArrows}>
                    {arrowButton([0, -1], t('map.pointUp'), <FaArrowUp />, 'up')}
                    {arrowButton([-1, 0], t('map.pointLeft'), <FaArrowLeft />, 'left')}
                    {arrowButton([1, 0], t('map.pointRight'), <FaArrowRight />, 'right')}
                    {arrowButton([0, 1], t('map.pointDown'), <FaArrowDown />, 'down')}
                </div>
                <div className={styles.pointSteps} role="group" aria-label={t('map.pointStep')}>
                    {STEPS_CM.map(cm => (
                        <button key={cm} type="button" className={cm === stepCm ? styles.active : ''}
                            aria-pressed={cm === stepCm} onClick={() => setStepCm(cm)}>{cm} cm</button>
                    ))}
                </div>
            </div>
            <div className={styles.pointEditorFields}>
                <label>X <input id="point-x" type="number" inputMode="numeric" value={draftX} onChange={e => commit('x', e.target.value)} /> cm</label>
                <label>Y <input id="point-y" type="number" inputMode="numeric" value={draftY} onChange={e => commit('y', e.target.value)} /> cm</label>
            </div>
            </div>
            <div className={styles.pointEditorHint}>
                {fromPrevCm !== null && <>{t('map.pointFromPrevious', { cm: fromPrevCm })} · </>}{t('map.pointDragHint')}
            </div>
            <div className={styles.pointEditorActions}>
                <button onClick={onDelete}>{t('map.pointDelete')}</button>
                <button onClick={onDone}>{t('common.ok')}</button>
            </div>
        </div>
    )
}
