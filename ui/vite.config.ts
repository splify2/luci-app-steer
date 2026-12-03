import { defineConfig } from 'vitest/config'

// Like Andromeda: local assets, no runtime CDN or Node on the router.
// A single IIFE lets even older LuCI load it without ES-module resolution.
export default defineConfig({
  base: './',
  resolve: { alias: { react: 'preact/compat' } },
  build: {
    target: 'es2020',
    lib: { entry: 'src/index.tsx', name: 'SteerLuci', formats: ['iife'], fileName: () => 'app.js', cssFileName: 'app' },
  },
  test: { environment: 'happy-dom' },
})
