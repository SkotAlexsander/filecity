import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    // Porta fixa: o tauri.conf.json aponta devUrl pra 5173. Se o Vite escolher outra
    // porta por conta própria, a janela abre em branco.
    port: 5173,
    strictPort: true,
    watch: {
      // src-tauri/target é onde o Rust escreve os .exe durante a compilação. Sem esta
      // exclusão o watcher do Vite tenta vigiar um arquivo que o compilador está
      // escrevendo e morre com EBUSY, derrubando o `tauri dev` inteiro.
      ignored: ['**/src-tauri/**'],
    },
  },
})
