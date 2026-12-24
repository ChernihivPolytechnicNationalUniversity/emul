import { readFile } from 'node:fs/promises'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { withoutDebug } from './backend/shared/src/elf.ts'

export const ISOLATION = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }

function runImages(): Plugin {
  const QUERY = '.elf?run'
  return {
    name: 'emul:run-images',
    enforce: 'pre',
    async load(id) {
      if (!id.endsWith(QUERY)) return null
      const file = id.slice(0, -'?run'.length)
      this.addWatchFile(file)
      const elf = await readFile(file)
      return { code: `export default ${JSON.stringify(Buffer.from(withoutDebug(elf) ?? elf).toString('base64'))}`, map: null }
    },
  }
}

export default defineConfig({
  plugins: [runImages(), react(), tailwindcss()],
  publicDir: false,
  // The core worker awaits its message port at top level, which the default iife worker bundle cannot express.
  worker: { format: 'es' },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
})
