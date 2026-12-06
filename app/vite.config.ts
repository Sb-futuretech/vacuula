import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import legacy from '@vitejs/plugin-legacy'

// https://vite.dev/config/
export default defineConfig({
    plugins: [
        react(),
        // Old browsers too, e.g. a car radio on Android 8 whose WebView can't be updated (Fully Kiosk):
        // browsers without ES modules get a separate legacy bundle; the modern one is lowered to
        // Chrome 64 (the first that loads it) and gets the polyfills it needs.
        legacy({
            targets: ['chrome >= 49', 'android >= 5'],
            modernTargets: ['chrome >= 64', 'edge >= 79', 'firefox >= 67', 'safari >= 14', 'ios >= 14'],
            modernPolyfills: true,
        }),
    ],
    build: {
        cssTarget: ['chrome61', 'safari14'],
    },
    base: "./",
    server: {
        proxy: {
            '/api': {
                target: process.env.VACUULA_API ?? 'http://localhost:8050',
                changeOrigin: true,
            },
        },
    },
})
