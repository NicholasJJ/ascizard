import { defineConfig } from 'vite';
import { sketches } from './src/editor/vitePlugin.js';

export default defineConfig({
  plugins: [sketches()], // lets /editor.html save into sketches/
  server: { port: 5173, strictPort: false },
  build: { target: 'esnext' },
  optimizeDeps: { esbuildOptions: { target: 'esnext' } },
});
