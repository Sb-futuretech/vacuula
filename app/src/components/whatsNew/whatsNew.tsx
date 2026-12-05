import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IconType } from 'react-icons'
import { MdPauseCircleOutline, MdOutlineHome, MdOpenWith, MdRadar, MdLayers, MdScreenRotation, MdPalette, MdSpeed, MdFormatListBulleted, MdErrorOutline, MdTranslate, MdBlock } from 'react-icons/md'
import Drawer from '../drawer/drawer'
import Button from '../button/button'
import styles from './whatsNew.module.scss'

// What changed for someone using the app, newest release first. Each item's texts are
// whatsNew.<key>.title / .text. A new release goes on top; the sheet shows once per device after it.
const RELEASES: { id: string, items: { key: string, icon: IconType }[] }[] = [
    {
        id: 'sb-1.4.0+nogo', // after sb 1.4.0, without a version of its own
        items: [
            { key: 'nogoOff', icon: MdBlock },
        ],
    },
    {
        id: 'sb-1.4.0+offbase', // after sb 1.4.0, without a version of its own
        items: [
            { key: 'offBase', icon: MdOutlineHome },
        ],
    },
    {
        id: 'sb-1.4.0+queue', // after sb 1.4.0, without a version of its own
        items: [
            { key: 'queueHold', icon: MdPauseCircleOutline },
        ],
    },
    {
        id: 'sb-1.4.0+points', // after sb 1.4.0, without a version of its own
        items: [
            { key: 'pointDrag', icon: MdOpenWith },
        ],
    },
    {
        id: 'sb-1.4.0',
        items: [
            { key: 'moreZones', icon: MdLayers },
            { key: 'lidar', icon: MdRadar },
            { key: 'turnMap', icon: MdScreenRotation },
            { key: 'colours', icon: MdPalette },
            { key: 'faster', icon: MdSpeed },
            { key: 'zoneList', icon: MdFormatListBulleted },
            { key: 'problems', icon: MdErrorOutline },
            { key: 'german', icon: MdTranslate },
        ],
    },
]

const SEEN_KEY = 'vacuula.whatsNewSeen'
// a device that never saw the sheet gets the last ones of these (it may have used the app before)
const FIRST_TIME_RELEASES = 2
// Settings asks for the sheet with this event
export const OPEN_WHATS_NEW = 'vacuula:whats-new'

const readSeen = () => { try { return localStorage.getItem(SEEN_KEY) } catch { return null } }
const writeSeen = (id: string) => { try { localStorage.setItem(SEEN_KEY, id) } catch { /* private mode: shown again next time */ } }

// the releases this device has not seen yet; [] when it is up to date
function unseen() {
    const seen = readSeen()
    if (seen === RELEASES[0].id) return []
    const at = seen ? RELEASES.findIndex(r => r.id === seen) : -1
    return at > 0 ? RELEASES.slice(0, at) : RELEASES.slice(0, FIRST_TIME_RELEASES)
}

export default function WhatsNew() {
    const { t } = useTranslation()
    const [shown, setShown] = useState(unseen)
    const [open, setOpen] = useState(() => shown.length > 0)

    // from the settings: the newest releases again, whether seen or not
    useEffect(() => {
        const show = () => { setShown(RELEASES.slice(0, FIRST_TIME_RELEASES)); setOpen(true) }
        window.addEventListener(OPEN_WHATS_NEW, show)
        return () => window.removeEventListener(OPEN_WHATS_NEW, show)
    }, [])

    const close = () => { writeSeen(RELEASES[0].id); setOpen(false) }

    return (
        <Drawer open={open} handle={false} onOpenChange={o => o ? setOpen(true) : close()} title={t('whatsNew.title')}
            footer={<Button text={t('whatsNew.done')} style='primary' onClick={close} />}>
            <div className={styles.list} data-testid="whats-new">
                {shown.map((release, r) => (
                    <section key={release.id}>
                        {shown.length > 1 && <h4 className={styles.release}>{r === 0 ? t('whatsNew.latest') : t('whatsNew.before')}</h4>}
                        {release.items.map(({ key, icon: Icon }) => (
                            <div key={key} className={styles.item}>
                                <span className={styles.icon}><Icon size={20} /></span>
                                <div>
                                    <strong>{t(`whatsNew.${key}.title` as any)}</strong>
                                    <p>{t(`whatsNew.${key}.text` as any)}</p>
                                </div>
                            </div>
                        ))}
                    </section>
                ))}
            </div>
        </Drawer>
    )
}
