import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The bundle AppHost lazy-imports from `ui.entry` (app.json). Every host module is external: the
// dashboard's import map resolves these bare specifiers to its own instances (one React, one SDK),
// so nothing the host provides is bundled twice.
export const HOST_MODULES = [
  'react',
  'react-dom',
  'react/jsx-runtime',
  'lucide-react',
  '@tanstack/react-query',
  '@kirocrew/app-sdk',
  '@kirocrew/app-sdk/ui',
]

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  build: {
    lib: {
      entry: 'src/index.tsx',
      formats: ['es'],
      fileName: () => 'index.mjs',
    },
    outDir: 'dist',
    emptyOutDir: true,
    // Committed (an install copies the folder; there is no build step), so it stays readable.
    minify: false,
    sourcemap: false,
    rolldownOptions: {
      external: HOST_MODULES,
    },
  },
})
