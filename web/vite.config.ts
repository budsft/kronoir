import solid from '@solidjs/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import { defineConfig } from 'vite'

const server = process.env.KRONOIR_SERVER ?? 'http://127.0.0.1:8700'

export default defineConfig({
  plugins: [
    tanstackRouter({ target: 'solid', autoCodeSplitting: true, quoteStyle: 'single' }),
    solid(),
    tailwindcss(),
  ],
  resolve: { alias: { '~': new URL('./src', import.meta.url).pathname } },
  // Its Solid parts must share one copy of the core.
  optimizeDeps: { exclude: ['@ui-sdk/core'] },
  build: { target: 'es2024' },
  server: {
    port: 5170,
    proxy: { '/api': server },
  },
})
