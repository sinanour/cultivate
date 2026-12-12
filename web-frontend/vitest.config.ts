import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
    plugins: [react()],
    test: {
        globals: true,
        watch: false,
        environment: 'jsdom',
        setupFiles: './src/__tests__/setup.ts',
        // Tests that render a whole page take up to a second each, and several times that when the CPU is busy. These
        // limits are for catching hangs, so the defaults (5 s, and 1 s in Testing Library, see setup.ts) are too tight.
        testTimeout: 20_000,
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            exclude: [
                'node_modules/',
                'src/__tests__/',
                '**/*.test.{ts,tsx}',
                '**/*.spec.{ts,tsx}',
            ],
        },
    },
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src'),
        },
    },
});
