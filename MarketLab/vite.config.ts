import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import {realpathSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

export default defineConfig({
  // Keep Rollup's HTML entry and project root on the same Windows drive
  // even when the project was opened through a mapped path.
  root:realpathSync.native(fileURLToPath(new URL('.',import.meta.url))),
  plugins:[react()],base:'./',
  server:{host:'127.0.0.1',proxy:{'/api':'http://127.0.0.1:8741'}},
  build:{target:'es2022',cssCodeSplit:false,chunkSizeWarningLimit:1800,
    rollupOptions:{output:{inlineDynamicImports:true}}},
})
