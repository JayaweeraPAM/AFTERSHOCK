import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { resolve } from 'node:path';
import { controllerRelay } from './server/controllerRelay.js';
import { multiplayerServer } from './server/multiplayer.js';

// `--mode phone` (npm run phone / npm run phone:preview) serves over HTTPS with a self-signed
// certificate. Phones only expose the tilt sensors (steering) to secure pages.
export default defineConfig(({ mode }) => {
  const https = mode === 'phone';
  return {
    plugins: [controllerRelay(), multiplayerServer(), ...(https ? [basicSsl()] : [])],
    server: {
      host: true, // listen on all interfaces so other devices on the LAN can connect
      port: 5173,
    },
    preview: {
      host: true,
      port: 4173,
    },
    build: {
      rollupOptions: {
        input: {
          main: resolve(import.meta.dirname, 'index.html'),
          controller: resolve(import.meta.dirname, 'controller.html'),
        },
      },
    },
  };
});
