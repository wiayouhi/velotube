import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const apiProxyTarget = process.env.API_PROXY_TARGET || 'http://127.0.0.1:4321';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true, // เปิดให้เข้าผ่าน IP ในวง LAN (192.168.x.x) ได้
    port: 5173,
    watch: {
      ignored: ['**/data/**', '**/dist-server/**', '**/downloads/**'],
    },
    proxy: {
      '/api': {
        target: apiProxyTarget,
        changeOrigin: true,
      },
    },
  },
});