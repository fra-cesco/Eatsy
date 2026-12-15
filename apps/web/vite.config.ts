import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In sviluppo le chiamate /api vanno al backend su :3000
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
});
