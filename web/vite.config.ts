import solid from '@solidjs/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import { defineConfig } from 'vite'

const server = process.env.KRONOIR_SERVER ?? 'http://127.0.0.1:8700'

export default defineConfig(({ mode }) => ({
  plugins: [
    tanstackRouter({ target: 'solid', autoCodeSplitting: true, quoteStyle: 'single' }),
    solid(),
    tailwindcss(),
  ],
  resolve: { alias: { '~': new URL('./src', import.meta.url).pathname } },
  // Its Solid parts must share one copy of the core.
  optimizeDeps: { exclude: ['@ui-sdk/core'] },
  build: {
    target: 'es2024',
    // Readable names in what the browser tests report.
    minify: mode === 'production',
    rolldownOptions: {
      output: {
        // Libraries change less often than the app, so browsers keep them longer.
        codeSplitting: {
          groups: [
            { name: 'framework', test: /node_modules.*(solid-js|@solidjs|@tanstack)/ },
            { name: 'interface', test: /node_modules/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5170,
    proxy: { '/api': server },
  },
}))
