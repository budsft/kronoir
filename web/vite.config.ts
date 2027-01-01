import solid from '@solidjs/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { defineConfig, type Plugin } from 'vite'

const server = process.env.KRONOIR_SERVER ?? 'http://127.0.0.1:8700'

/**
 * Puts a compressed copy beside every script and stylesheet, so that the server
 * only has to send it. Compressing them on each request took most of its
 * memory. Browsers take Brotli over HTTPS only, so a server in a home network
 * needs the gzip copy.
 */
const compressed = (): Plugin => ({
  name: 'compressed',
  apply: (_, { mode }) => mode === 'production',
  writeBundle({ dir }, bundle) {
    for (const name of Object.keys(bundle).filter((name) => /\.(js|css)$/.test(name))) {
      const file = join(dir!, name)
      const content = readFileSync(file)
      writeFileSync(`${file}.br`, brotliCompressSync(content))
      writeFileSync(`${file}.gz`, gzipSync(content, { level: 9 }))
    }
  },
})

export default defineConfig(({ mode }) => ({
  plugins: [
    tanstackRouter({ target: 'solid', autoCodeSplitting: true, quoteStyle: 'single' }),
    solid(),
    tailwindcss(),
    compressed(),
  ],
  resolve: { alias: { '~': new URL('./src', import.meta.url).pathname } },
  // Its Solid parts must share one copy of the core.
  optimizeDeps: { exclude: ['@ui-sdk/core'] },
  build: {
    target: 'es2024',
    // Readable names in what the browser tests report.
    minify: mode === 'production',
    // The content security policy refuses fonts from data URLs, and a file of
    // its own is only loaded when a page needs one of its characters.
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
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
