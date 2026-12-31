import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { countLines } from './e2e/coveragePlugin'

export default defineConfig({
  main: {
    plugins: [countLines()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@foundation': resolve('src/renderer/src/foundation')
      }
    }
  },
  preload: {
    plugins: [countLines()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@foundation': resolve('src/renderer/src/foundation')
      }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          recorderPreload: resolve(__dirname, 'src/preload/recorderPreload.ts')
        }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@assets': resolve('src/renderer/src/assets'),
        '@components': resolve('src/renderer/src/components'),
        '@pages': resolve('src/renderer/src/pages'),
        '@templates': resolve('src/renderer/src/templates'),
        '@foundation': resolve('src/renderer/src/foundation'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [countLines(), react()]
  }
})
