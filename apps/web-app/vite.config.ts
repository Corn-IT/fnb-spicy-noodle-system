import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const proxyTarget = process.env.VITE_DEV_PROXY_TARGET || 'http://localhost:3000';

const apiProxyConfig = {
  '/api': {
    target: proxyTarget,
    changeOrigin: true,
  },
  '/socket.io': {
    target: proxyTarget,
    ws: true,
    changeOrigin: true,
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
    proxy: apiProxyConfig,
  },
  preview: {
    host: true,
    port: 4173,
    allowedHosts: true,
    proxy: apiProxyConfig,
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  build: {
    target: ['chrome71', 'edge79', 'firefox78', 'safari12.1', 'ios12.2'],
    cssTarget: ['chrome71', 'edge79', 'firefox78', 'safari12.1', 'ios12.2'],
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'shared-catalog',
              test: /[\\/]packages[\\/]shared[\\/].*message-catalog/,
            },
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom)[\\/]/,
            },
            {
              name: 'vendor-radix',
              test: /[\\/]node_modules[\\/]@radix-ui[\\/]/,
            },
            {
              name: 'vendor-tanstack',
              test: /[\\/]node_modules[\\/]@tanstack[\\/]/,
            },
            {
              name: 'vendor-icons',
              test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
            },
            {
              name: 'vendor-zod',
              test: /[\\/]node_modules[\\/]zod[\\/]/,
            },
          ],
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    execArgv: ['--require', path.resolve(import.meta.dirname, './src/vitest-zlib-polyfill.cjs')],
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['dist/**', 'node_modules/**'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'dist/**',
        'node_modules/**',
        'src/**/*.test.{ts,tsx}',
        'src/**/*.spec.{ts,tsx}',
        'src/**/__tests__/**',
        'src/test-setup.ts',
        'src/vitest-zlib-polyfill.cjs',
        'src/main.tsx',
        'src/index.ts',
        'src/vite-env.d.ts',
        'src/**/index.ts',
        'src/**/*-types.ts',
        'src/features/pos-counter/touch/elapsed-time.ts',
        'src/features/pos-counter/touch/touch-confirm-dialog.tsx',
        'src/features/pos-counter/touch/touch-layout-dialog.tsx',
        'src/features/pos-counter/touch/touch-layout.ts',
        'src/features/pos-counter/touch/use-media-query.ts',
        'src/features/pos-counter/touch/use-touch-ui-root.ts',
        'src/**/*.css',
      ],
      reporter: ['text', 'lcov', 'html'],
      thresholds: {
        'src/components/audit-history-drawer/*.{ts,tsx}': {
          perFile: true, statements: 95, branches: 95, functions: 95, lines: 95,
        },
        statements: 85,
        branches: 76,
        functions: 80,
        lines: 85,
      },
    },
  },
});
