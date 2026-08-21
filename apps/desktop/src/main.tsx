import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/global.css'
import { App } from './app/App.tsx'
import { aplicarVariaveisDeClasse } from './domain/cityColors.ts'

// Antes do primeiro render: o CSS lê `--cls-*` e a cena 3D lê o objeto TS. Uma fonte só.
aplicarVariaveisDeClasse()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
