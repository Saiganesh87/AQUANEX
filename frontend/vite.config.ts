import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'apple-touch-icon.png'],
      manifest: {
        name: 'AQUANEX Marine Intelligence Platform',
        short_name: 'AQUANEX',
        description: 'Agentic AI Marine Intelligence, Weather Forecasting, Fisheries Analytics & Maritime Safety Platform',
        theme_color: '#0b1e33',
        background_color: '#0a1422',
        display: 'standalone',
        icons: [
          {
            src: 'favicon.svg',
            sizes: '192x192',
            type: 'image/svg+xml'
          },
          {
            src: 'favicon.svg',
            sizes: '512x512',
            type: 'image/svg+xml'
          }
        ]
      }
    })
  ],
  // Pinned: backend CORS (Laptop A server.ts) allows exactly this origin.
  server: { port: 5173, strictPort: true },
})
