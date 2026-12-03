import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Published at https://mjmelon.github.io/Mantap/
export default defineConfig({
  base: '/Mantap/',
  plugins: [react()],
  build: {
    sourcemap: false,
    // Two pages: the Mantap app, and Machinery (Worker CMMS phone screens) at /Mantap/machinery/
    rollupOptions: {
      input: {
        main: 'index.html',
        machinery: 'machinery/index.html',
      },
    },
  },
});
