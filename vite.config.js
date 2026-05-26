import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor':    ['react', 'react-dom'],
          'supabase-vendor': ['@supabase/supabase-js'],
          'xlsx-vendor':     ['xlsx'],
          'icons-vendor':    ['lucide-react'],
        },
      },
    },
  },
})
