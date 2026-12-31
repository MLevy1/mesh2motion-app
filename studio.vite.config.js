import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { copyFileSync } from 'node:fs'
// Separate build; no changes to the upstream app's entry points.
export default defineConfig({
  root: 'src/studio',
  base: './',
  publicDir: false,
  plugins: [{ name: 'studio-license-notices', closeBundle() {
    copyFileSync(resolve('src/studio/workspace.js'),resolve('studio/workspace.js'))
    copyFileSync(resolve('LICENSE-MIT.MD'),resolve('studio/LICENSE-Mesh2Motion.MD'))
    copyFileSync(resolve('LICENSE-CC0.MD'),resolve('studio/LICENSE-assets.MD'))
    copyFileSync(resolve('node_modules/three/LICENSE'),resolve('studio/LICENSE-three.txt'))
  } }],
  build: { outDir: '../../studio', emptyOutDir: true, assetsDir: 'bundle',
    rollupOptions: { input: resolve('src/studio/index.html') } }
})
