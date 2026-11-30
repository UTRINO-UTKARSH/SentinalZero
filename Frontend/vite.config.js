import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
  },
  plugins: [react(),tailwindcss()],
  server: {
    // the backend (../backend) holds the Scrapingdog key; the browser only ever calls /api
    proxy: { '/api': 'http://localhost:8787' },
  },
})
