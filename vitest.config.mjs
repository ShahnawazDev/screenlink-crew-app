import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: {
    // The two host SDK modules exist only inside a running Kiro Crew dashboard (its import map
    // serves them). Tests resolve them to small local stand-ins.
    alias: [
      { find: /^@kirocrew\/app-sdk\/ui$/, replacement: here('./test/stubs/app-sdk-ui.tsx') },
      { find: /^@kirocrew\/app-sdk$/, replacement: here('./test/stubs/app-sdk.ts') },
    ],
  },
  test: {
    include: ['test/**/*.test.{mjs,ts,tsx}'],
    environment: 'node',
    testTimeout: 30_000,
  },
})
