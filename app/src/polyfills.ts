// Old Android WebViews (car radio on Android 8, WebView not updatable) lack ResizeObserver, which the
// maps use for their size. core-js (plugin-legacy) does not cover it, so a small stand-in: it reports
// each observed element's size at the start, on window resizes and every second while it changed.
if (typeof window !== 'undefined' && !('ResizeObserver' in window)) {
    type Entry = { target: Element, contentRect: DOMRectReadOnly }
    class ResizeObserverFallback {
        private els = new Map<Element, string>()
        private timer: number | undefined
        private readonly callback: (entries: Entry[], observer: unknown) => void
        constructor(callback: (entries: Entry[], observer: unknown) => void) {
            this.callback = callback
        }
        private check = () => {
            const changed: Entry[] = []
            this.els.forEach((last, el) => {
                const r = el.getBoundingClientRect()
                const key = `${r.width}x${r.height}`
                if (key !== last) {
                    this.els.set(el, key)
                    changed.push({ target: el, contentRect: { x: 0, y: 0, top: 0, left: 0, width: r.width, height: r.height, right: r.width, bottom: r.height, toJSON: () => ({}) } as DOMRectReadOnly })
                }
            })
            if (changed.length) this.callback(changed, this)
        }
        observe(el: Element) {
            this.els.set(el, '')
            if (this.timer === undefined) {
                this.timer = window.setInterval(this.check, 1000)
                window.addEventListener('resize', this.check)
            }
            window.setTimeout(this.check, 0)
        }
        unobserve(el: Element) {
            this.els.delete(el)
        }
        disconnect() {
            this.els.clear()
            clearInterval(this.timer)
            this.timer = undefined
            window.removeEventListener('resize', this.check)
        }
    }
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverFallback
}

export { }
