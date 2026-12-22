import { defineConfig } from 'vite';
import { sketches } from './src/editor/vitePlugin.js';
import { recorder } from './src/editor/recordPlugin.js';

export default defineConfig({
  base: './', // (the built site is served from a folder, not from the top of its domain: GitHub Pages)
  plugins: [sketches(), recorder()], // lets /editor.html save into sketches/, and the game film itself (src/record/)
  server: { port: 5173, strictPort: false },
  build: { target: 'esnext', rollupOptions: { input: { index: 'index.html', editor: 'editor.html' } } }, // the game, and the level editor
  optimizeDeps: { esbuildOptions: { target: 'esnext' } },
});
