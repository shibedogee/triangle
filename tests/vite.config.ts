// Serves the repository root, so a browser test can import engine source files by path.
import { defineConfig } from 'vite';

export default defineConfig({
  root: new URL('..', import.meta.url).pathname,
  server: { port: 4173, strictPort: true, hmr: false },
  appType: 'mpa',
});
