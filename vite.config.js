import { defineConfig } from 'vite';
import { sketches } from './src/editor/vitePlugin.js';
import { recorder } from './src/editor/recordPlugin.js';

export default defineConfig({
  plugins: [sketches(), recorder()], // lets /editor.html save into sketches/, and the game film itself (src/record/)
  server: { port: 5173, strictPort: false },
  build: { target: 'esnext' },
  optimizeDeps: { esbuildOptions: { target: 'esnext' } },
});
