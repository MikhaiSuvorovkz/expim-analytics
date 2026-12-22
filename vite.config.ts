import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  root: 'web',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./web/src', import.meta.url)) } },
  build: {
    outDir: '../dist', emptyOutDir: true,
    rollupOptions: { output: { manualChunks: { charts: ['recharts'] } } },
  },
  server: {
    host: '0.0.0.0',
    strictPort: true,
    // Colima does not always relay host file events into bind mounts.
    watch: { usePolling: true, interval: 700 },
    proxy: {
      '/api/operations': 'http://operations:3000',
      '/api/analytics': 'http://analytics:3000',
    },
  },
})
