/* global process */
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Forward /api calls to the Express backend (avoids CORS in development).
    // In Docker, docker-compose sets API_PROXY_TARGET=http://backend:5000.
    proxy: {
      '/api': process.env.API_PROXY_TARGET || 'http://localhost:5001',
    },
  },
})
