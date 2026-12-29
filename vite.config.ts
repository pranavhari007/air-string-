// @ts-expect-error Node built-ins are available in Vite config runtime without @types/node
import fs from 'node:fs';
// @ts-expect-error Node built-ins are available in Vite config runtime without @types/node
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Serves /public/wasm/*.js directly in dev mode so ES module workers calling
 * import('/wasm/vision_wasm_internal.js') do not trigger Vite's public-dir HMR overlay.
 */
function mediaPipeWasmDevPlugin(): Plugin {
  return {
    name: 'mediapipe-wasm-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl: string | undefined = (req as { url?: string }).url;
        const cleanUrl = rawUrl?.split('?')[0];
        if (!cleanUrl || !cleanUrl.startsWith('/wasm/') || !cleanUrl.endsWith('.js')) {
          return next();
        }
        // @ts-expect-error process is available in Vite Node runtime
        const filePath = path.resolve(process.cwd(), 'public', cleanUrl.slice(1));
        if (!fs.existsSync(filePath)) {
          return next();
        }
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        fs.createReadStream(filePath).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), mediaPipeWasmDevPlugin()],
  server: {
    port: 5173,
    host: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['@mediapipe/tasks-vision'],
  },
});
