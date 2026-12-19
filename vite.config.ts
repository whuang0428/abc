import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // The game ships a single script with no modulepreload links to polyfill.
  build: { modulePreload: { polyfill: false } },
});
