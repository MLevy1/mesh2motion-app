import { defineConfig } from 'vite'
import { resolve } from 'node:path'
// Separate build; no changes to the upstream app's entry points.
export default defineConfig({
  root: 'src/studio',
  base: './',
  publicDir: false,
  build: { outDir: '../../studio', emptyOutDir: true, assetsDir: 'bundle',
    rollupOptions: { input: resolve('src/studio/index.html') } }
})
