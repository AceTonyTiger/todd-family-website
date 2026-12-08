import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
// Node typings are not installed in the frontend dependency tree. These imports
// are used only by Vite's Node-side configuration, never in browser code.
// @ts-ignore Node runtime module; Vite executes this config in Node.
import { pathToFileURL } from 'node:url'
// @ts-ignore Node runtime module; Vite executes this config in Node.
import path from 'node:path'

declare const process: {
  env: Record<string, string | undefined>
  cwd(): string
}

export default defineConfig(async () => {
  const localArchive = process.env.TODD_LOCAL_ARCHIVE === '1'
  const localPlugins = localArchive
    ? [(await import(pathToFileURL(path.resolve(process.cwd(), 'scripts/local-archive-sync-plugin.mjs')).href)).localArchiveSyncPlugin()]
    : []
  const repositoryName = process.env.GITHUB_REPOSITORY?.split('/')[1] || 'todd-family-website'

  return {
    base: process.env.GITHUB_PAGES === 'true' ? `/${repositoryName}/` : '/',
    plugins: [react(), ...localPlugins],
    server: localArchive ? {
      host: '127.0.0.1',
      headers: {
        'Content-Security-Policy': "default-src 'self'; connect-src 'self' http://127.0.0.1:55331 https://api.geoapify.com ws://127.0.0.1:5173; img-src 'self' http://127.0.0.1:55331 https://tile.openstreetmap.org data: blob:; media-src 'self' http://127.0.0.1:55331 data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Content-Type-Options': 'nosniff',
      },
    } : undefined,
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('/node_modules/@supabase/')) return 'supabase-client'
            if (id.includes('/node_modules/react-dom/') || id.includes('/node_modules/react/')) return 'react-vendor'
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: './src/test-setup.ts',
      // Backend security suites run with Deno against local Supabase, not Vitest.
      exclude: ['**/node_modules/**', '**/dist/**', 'supabase/**', 'scripts/tests/**'],
    },
  }
})
