import Navbar from "./components/navbar/navbar"
import Map from "./pages/map/map"
import styles from './app.module.scss'
import { Routes, Route } from "react-router"
import Runs from "./pages/runs/runs"
import Topbar from "./components/topbar/topbar"
import Home from "./pages/home/home"
import AppLoadingIndicator from "./components/appLoadingIndicator/appLoadingIndicator"
import Schedule from "./pages/schedule/schedule"
import Settings from "./pages/settings/settings"
import Drive from "./pages/drive/drive"
import { RequireRobot } from "./components/require/requireRobot"
import { RequireRobots } from "./components/require/requireRobots"
import Toaster from "./components/toast/toaster"
import ErrorBoundary from "./components/errorBoundary/errorBoundary"
import { useLocation } from "react-router"
import WhatsNew from "./components/whatsNew/whatsNew"
import Display from "./pages/display/display"

// a crashed page shows its error instead of a black app; going to another page tries again
const PageBoundary = ({ children }: { children: React.ReactNode }) => {
    const { pathname } = useLocation()
    return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
}

// /display: a wall display (car radio, Home Assistant webpage) without top bar and navigation
const isDisplay = (pathname: string) => pathname === '/display' || pathname.endsWith('/display')

const App = () => {
    const { pathname } = useLocation()
    if (isDisplay(pathname)) return (
        <>
            <AppLoadingIndicator />
            <Toaster />
            <RequireRobots>
                <RequireRobot>
                    <ErrorBoundary resetKey={pathname}><Display /></ErrorBoundary>
                </RequireRobot>
            </RequireRobots>
        </>
    )
    return <Shell />
}

const Shell = () => (
    <div className={styles.app}>
        <AppLoadingIndicator />
        <Toaster />
        <RequireRobots>
            <WhatsNew />
            <div className={styles.topbar}>
                <Topbar />
            </div>
            <div className={styles.content}>
                <RequireRobot>
                    <PageBoundary>
                    <Routes>
                        <Route index element={<Home />} />
                        <Route path="runs" element={<Runs />} />
                        <Route path="map" element={<Map />} />
                        <Route path="schedule" element={<Schedule />} />
                        <Route path="settings" element={<Settings />} />
                        <Route path="drive" element={<Drive />} />
                    </Routes>
                    </PageBoundary>
                </RequireRobot>
            </div>
            <div className={styles.navbar}>
                <Navbar />
            </div>
        </RequireRobots>
    </div>
)

export default App

