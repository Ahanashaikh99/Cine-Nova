import react from '@vitejs/plugin-react'
import { env } from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const proxy = {
  // Keep the frontend module /api.mjs outside the API proxy.
  '/api/': { target: env.API_PROXY_TARGET || 'http://127.0.0.1:5001', changeOrigin: true },
}

export default defineConfig({
  base: './',
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
  build: {
    rolldownOptions: {
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        reactDemo: fileURLToPath(new URL('./react-demo.html', import.meta.url)),
      },
    },
  },
})
