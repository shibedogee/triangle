// Serves the repository root, so a browser test can import engine source files by path.
import { join } from 'node:path';
import { defineConfig } from 'vite';
import { gameScripts } from '../games/first-playable/game-scripts.ts';

export default defineConfig({
  root: join(import.meta.dirname, '..'),
  server: { port: 4173, strictPort: true, hmr: false },
  appType: 'mpa',
  plugins: [gameScripts()],
});
