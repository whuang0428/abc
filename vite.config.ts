import { defineConfig } from 'vite';
import * as lessons from './src/lessons.ts';

export default defineConfig({
  base: './',
  plugins: [{
    name: 'lesson-data',
    apply: 'build',
    transformIndexHtml(html) {
      return {
        // Drop tag indentation while retaining newlines between inline elements.
        html: html.replace(/^ +(?=<)/gm, ''),
        tags: [{
          tag: 'script', injectTo: 'body', attrs: { id: 'lessons', type: 'application/json' },
          children: JSON.stringify(lessons).replaceAll('<', '\\u003c'),
        }],
      };
    },
  }],
  // The lawn is a separate, on-demand module with no preload dependencies.
  build: { modulePreload: { polyfill: false } },
});
