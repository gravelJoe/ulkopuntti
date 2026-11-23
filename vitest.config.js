import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Separate from vite.config.js so tests don't load the HTTPS dev certificate plugin.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
  },
});
