import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base './' lets the same build run on GitHub Pages (/repo/), Cloudflare Pages and as a hosted artifact.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { chunkSizeWarningLimit: 900 },
})
