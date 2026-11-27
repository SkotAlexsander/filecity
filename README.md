# FileCity

Gerenciador de arquivos para Windows que desenha o disco como uma cidade isométrica: cada projeto vira um quarteirão, cada arquivo um prédio, e a altura do prédio é o tamanho do arquivo.

**Estado:** parado (desde ago/2026) · última mudança real: 21/08/2026 (`60b7043`, "As sete melhorias")

## Prints

![FileCity no navegador, com o mundo de exemplo (1440×900)](docs/prints/filecity-desktop.webp)

![A mesma tela em ultrawide (2040×790)](docs/prints/filecity-ultrawide.webp)

Tirados em 27/11/2026 com `npm run dev` no navegador, que abre o **mundo de exemplo** (`src/domain/sampleIndex.ts`): os projetos ORION, NEXUS etc. são dados de demonstração, não um disco real. Em 2040×790 o painel "Legenda" fica cortado embaixo. Celular não se aplica: é um programa de desktop. As capturas antigas, com um disco de verdade, estão em [`capturas/`](capturas/).

## O que tem pronto

Conferido no código e no histórico de [`docs/40_MELHORIAS.md`](docs/40_MELHORIAS.md):

- Cidade 3D (React Three Fiber) com classes por cor: trabalho, pessoal, comum, programa, sistema, descartável.
- Indexação dos discos num Web Worker (`src/workers/indexador.ts`), com cache do mundo classificado.
- Host em Python (`apps/desktop/host/servidor.py`): volumes, varredura, operações de arquivo, terminal e vigia de disco (`ReadDirectoryChangesW`).
- Explorador com tamanho de pasta, seleção múltipla, arrastar para mover, renomear, mandar para a Lixeira.
- Terminal embutido na pasta aberta (botão `>_` na ficha do projeto).
- Busca no topo (casa caminho, mas ainda olha o índice, não o disco).
- Backend Rust em `src-tauri/`: inteiro, mas **nunca compilou nesta máquina** (o Smart App Control bloqueia o build do Cargo). Por isso o host é Python.

## Onde parou e próximo passo

O último commit fechou as sete frentes do `40_MELHORIAS.md`. O que ficou aberto, na ordem do próprio documento:

1. Adiar o `postprocessing` (o item mais barato ainda aberto).
2. Mapa de espaço por classe.
3. Ordenar clicando no cabeçalho, desfazer o renomear, regras de classe editáveis.
4. Bairros por classe dentro da cidade.
5. Validar a detecção do PowerShell 7 (feita, mas o 7 não estava instalado para testar).

## Como rodar

Precisa de Windows, Python 3.10+ e Node 20+.

```powershell
powershell -ExecutionPolicy Bypass -File iniciar.ps1
```

Na mão:

```powershell
cd apps/desktop
npm install
npm run build
pip install -r host/requirements.txt
cd host
python desktop.py
```

Só a interface, no navegador e com dados de exemplo: `cd apps/desktop && npm install && npm run dev` (porta 5173).

## Stack e pastas

React 19 + TypeScript + Vite + Three.js (React Three Fiber, drei, postprocessing) · host Python com Flask + pywebview · `src-tauri/` em Rust (parado).

```text
apps/desktop/
  src/domain/     o mundo: classes, cores, layout, cidade
  src/platform/   a fronteira com o disco (host, classificação, ingestão)
  src/workers/    indexador fora da thread da interface
  host/           servidor Python + janela nativa
  bancada/        medições e verificações
  src-tauri/      backend Rust, nunca compilado aqui
capturas/         prints antigos, com disco real
docs/             leis da cidade, melhorias, README detalhado
```

## Mais detalhes

O README completo anterior (por que existe, como ele classifica, números medidos, o que ele não faz, origem) está em [`docs/README-detalhado.md`](docs/README-detalhado.md).

## Licença

MIT. O projeto nasceu de uma especificação de 37 documentos recebida pronta, que não está no repositório por não ser nossa para redistribuir.
