import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import * as path from 'path'

const TESTS = 'test/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './test/setup.ts',
    // From version 25 Node has a localStorage of its own, which hides jsdom's
    execArgv: ['--no-experimental-webstorage'],
    projects: [
      { extends: true, test: { name: 'unit', include: [TESTS], exclude: ['test/integration/**'] } },
      {
        extends: true,
        test: { name: 'integration', include: [TESTS.replace('test/', 'test/integration/')] }
      }
    ],
    coverage: {
      provider: 'v8',
      // Files that no test loads count too
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.d.ts'],
      reporter: ['text-summary', 'json']
    }
  },
  resolve: {
    alias: [
      // Without this Vitest finds no entry for the package, and leaves the editor out of the coverage
      {
        find: /^monaco-editor$/,
        replacement: path.resolve(
          __dirname,
          './node_modules/monaco-editor/esm/vs/editor/editor.main.js'
        )
      },
      { find: '@renderer', replacement: path.resolve(__dirname, './src/renderer/src') },
      { find: '@assets', replacement: path.resolve(__dirname, './src/renderer/src/assets') },
      {
        find: '@components',
        replacement: path.resolve(__dirname, './src/renderer/src/components')
      },
      {
        find: '@foundation',
        replacement: path.resolve(__dirname, './src/renderer/src/foundation')
      },
      { find: '@pages', replacement: path.resolve(__dirname, './src/renderer/src/pages') },
      { find: '@templates', replacement: path.resolve(__dirname, './src/renderer/src/templates') },
      { find: '@shared', replacement: path.resolve(__dirname, './src/shared') }
    ]
  }
})
