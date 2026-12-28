import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

// A machine without a GPU draws both WebGPU and WebGL2 with Chrome's software renderer.
// --enable-features=Vulkan is needed: without it, reading a WebGPU canvas back loses the device.
const softwareGpu = [
  '--enable-unsafe-webgpu',
  '--enable-features=Vulkan',
  '--use-vulkan=swiftshader',
  '--use-angle=vulkan',
  '--disable-vulkan-surface',
  // Like in a normal window. Without it, headless Chrome allows sound before the first click.
  '--autoplay-policy=document-user-activation-required',
];

const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';

export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  timeout: 30_000,
  workers: 2,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 1280, height: 720 },
    launchOptions: {
      args: softwareGpu,
      ...(existsSync(chrome) ? { executablePath: chrome } : {}),
    },
  },
  webServer: {
    command: 'npx vite --config tests/vite.config.ts --host 127.0.0.1',
    url: 'http://127.0.0.1:4173/tests/blank.html',
    reuseExistingServer: true,
  },
});
