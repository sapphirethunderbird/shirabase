import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      // The university's syllabus PDF endpoint sends no CORS headers, so the
      // browser can't fetch it directly. This mirrors api/syllabus-pdf.ts, which
      // serves the same path on a deployed build. Note that dev talks to the
      // upstream directly — run `vercel dev` to exercise the function itself.
      '/api/syllabus-pdf': {
        target: 'https://www.kyoumu.jimu.yamaguchi-u.ac.jp',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/syllabus-pdf/, '/portal/Pdf/Pdf.aspx'),
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'api/**/*.test.ts'],
  },
});
