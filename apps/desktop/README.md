# FILECITY — aplicativo de desktop

Vite + React + TypeScript + React Three Fiber, numa janela nativa do Windows servida por um
host Python (`host/`). Lê os discos de verdade e monta a cidade a partir deles.

Estado (2026-08-20): roda pelo atalho `FileCity.lnk` na Área de Trabalho. Verificado na
janela real — WebGL renderiza no WebView2, os 3 volumes desta máquina são detectados com
rótulo e capacidade, e a varredura de C: leu 420 mil arquivos montando a cidade ao vivo,
com 0 erro de console.

## Rodar

```
npm install
npm run dev
```

## Modelo (Lei V revisada)

A hierarquia mudou na reformulação:

```
antes:  Distrito > Prédio (= projeto) > Arquivo
agora:  Cidade (= projeto) > Prédio (= arquivo ou skill)   +   Conexões entre cidades
```

Modelo híbrido: `sourcePath` amarra cada entidade ao filesystem real (Lei I), mas a topologia
exibida é de TRABALHO — o que está ativo, o que flui, o que depende do quê.

## Estrutura

```
src/
├── app/App.tsx          Canvas ortográfico + bloom + cena
├── domain/
│   ├── indexing.ts       CONTRATO do indexador + derivação do mundo
│   ├── layout.ts         posicionamento automático das cidades e das conexões
│   ├── sampleIndex.ts    índice de exemplo e gerador de carga
│   ├── world.ts          seleção de mundo (?carga=NxM)
│   └── cityColors.ts     Lei X (cor de estado)
├── state/               seleção (cidade → prédio)
├── 3d/
│   ├── world/            malha do chão + partículas
│   ├── city/             plataforma, rótulo em canvas, card ancorado
│   ├── buildings/        geometria fundida da cidade + textura de janelas
│   ├── links/            rotas ortogonais e pulsos de tráfego
│   ├── props/            antenas
│   └── camera/           IsoRig — ortográfica travada em isométrico
├── platform/
│   ├── nativeDisk.ts     ATIVO — fala com o host Python (volumes, varredura, revelar)
│   ├── tauriDisk.ts      reserva — mesmo contrato, via IPC do Tauri (ver "Por que não é o Tauri")
│   ├── browserDirectory.ts  modo navegador: seletor de pasta
│   ├── classify.ts       corte de cidade a partir da árvore de disco
│   ├── scan.ts           dobra pura (arquivos → projetos)
│   └── ingest.ts         ingestão progressiva durante a varredura
└── components/
    ├── Hud.tsx           composição da camada 2D
    └── hud/              topo/busca, sidebar, painéis, ícones

host/                     motor de leitura de disco (substitui o Rust)
├── servidor.py           volumes, varredura por SSE, revelar no explorador
├── desktop.py            janela nativa (pywebview) + servidor em thread
└── filecity.ico          ícone do atalho

src-tauri/                backend Rust — íntegro, mas bloqueado nesta máquina
```

## Decisões que não são estéticas

**Callback passado a um controle do drei PRECISA ter identidade estável.** O `MapControls`
tem um efeito cujas dependências incluem `onStart`/`onChange`, e a limpeza desse efeito chama
`controls.dispose()`. Com uma seta inline, a identidade muda a cada render, o efeito roda de
novo e os controles são desconectados no meio da interação — o `pointermove` registrado no
`pointerdown` some junto e o arraste morre no primeiro movimento. O sintoma era a câmera não
responder a arrastar nem a rolar, **sem um único erro no console**. Todo callback passado ali
vai memoizado.

**As estradas saem da árvore de diretórios, não de invenção.** Num disco real quase nenhum
projeto declara dependência de outro, então o mapa nascia com **zero** estradas — dezenas de
cidades soltas, sem malha. Mas existe uma relação verdadeira e gratuita: **projetos na mesma
pasta-mãe são vizinhos**. Ligados em ESTRELA a partir do maior do grupo, não em malha completa
— vinte irmãos todos-com-todos são 190 arestas e o mapa vira a teia que a Lei XXIV proíbe; em
estrela são 19 e leem como rua local convergindo numa via principal. E são **visualmente
distintas** das dependências declaradas (traço fino, sem halo, sem pulso), porque a Lei II exige
que o inferido não se disfarce de confirmado.

**Estrada não anima, então estrada não custa um objeto de desenho cada.** Todas as de
vizinhança são fundidas em **2** `<Line segments>` — um grupo aceso (ligado à seleção) e um
recuado. Dependências declaradas seguem individuais porque de fato animam. Este projeto já
tinha decidido que draw call é a métrica que importa; uma malha de ruas mais cara que a cidade
inteira inverteria isso.

**O tráfego aéreo existe, mas com semente.** Naves cruzam entre as cidades num único
InstancedMesh (1 draw call para até 40). As rotas saem de cidades reais e a contagem acompanha
o tamanho do mundo — tráfego é informação, não enfeite (Lei IX). Não recebem clique, para nunca
roubarem a seleção de um prédio (Lei III), e somem com "reduzir movimento" (Lei XIV).

**As cidades são espalhadas, não enfileiradas — mas o sorteio tem semente.** O layout era uma
espiral quadrada: compacto e previsível, com cara de planilha, porque a posição era o índice
do array. Agora cada cidade sorteia posições até achar uma sem colisão (dart throwing, primo
do Poisson disk). O sorteio usa PRNG semeado pelos ids — nunca `Math.random()`: indexar o
mesmo disco duas vezes precisa devolver o mesmo mundo, senão a memória espacial (o único
motivo de existir uma cidade em vez de uma lista) vira ruído a cada abertura. A maior fica no
centro e as pequenas se acomodam em volta.

**A câmera não rotaciona.** O valor da cidade é a memória espacial ("Nexus fica à direita").
Órbita livre destrói isso a cada arraste. Direção travada em (1,1,1) normalizado — isometria
verdadeira, onde as três faces de um cubo têm a mesma área e alturas são comparáveis a olho.

**Nada busca recurso pela rede em runtime.** O `<Text>` do drei foi descartado porque o troika
baixa a fonte de um CDN e, sem rede, suspende para sempre e apaga a cena inteira sem erro
visível. Rótulos são desenhados em canvas 2D. Isso é requisito, não preferência: o alvo é um
app local-first empacotado com Tauri.

**Rotas são ortogonais.** Diagonal livre vira espaguete acima de três conexões; o ângulo reto
faz a malha ler como circuito. Quando o desalinhamento num eixo é menor que o raio do destino,
a rota degenera para reta — sem isso o trecho final aponta para trás e entra pelo lado errado.

**Uma cidade custa 2 draw calls, não 2 por arquivo.** Todos os prédios de um projeto são
fundidos numa geometria só (`cityGeometry.ts`). Sem isso, 800 arquivos custariam 1600 draw
calls e a GPU passaria mais tempo recebendo ordens do que desenhando. O preço é que hover e
seleção não podem trocar o material de um prédio: quem faz o destaque é um mesh único que se
move até o prédio ativo.

**O enquadramento sai dos dados, não de constante.** O número de projetos indexados é o que
for; zoom cravado ou deixa o mundo minúsculo ou joga metade para fora. `fitWorld()` enquadra no
retângulo que sobra depois do HUD — centralizar na janela inteira esconde as cidades das pontas
sob a barra de busca e a coluna de painéis.

## Medições

Contra o build de produção, 1600×900, `?carga=NxM&diag`:

| mundo | prédios | draw calls | triângulos | boot |
|---|---|---|---|---|
| exemplo | ~96 | 67 | 2.9k | 1.4s |
| 12×150 | 1800 | 136 | 24.6k | 0.8s |
| 24×400 | 9600 | 233 | 119.8k | 1.5s |

Draw calls crescem com a contagem de CIDADES, não de arquivos. Sem a fusão, 24×400 custaria
mais de 19 mil chamadas.

**Remedição em 2026-08-21** (a tabela acima é de antes do HUD e das estradas):

| mundo | draw calls | triângulos | boot |
|---|---|---|---|
| 8×40 | 102 | 6,5k | 0,45s |
| 40×100 | 336 | 47k | 0,54s |
| 120×200 | 766 | 201k | 1,6s |

⚠️ **A conta real hoje é ~6,4 draw calls por cidade, não 2.** A fusão de prédios continua
valendo; o que cresceu em volta foi rótulo de chão, plataforma e conexão declarada. Com 179
projetos indexados de disco real, espere passar de mil chamadas. Não é urgente numa GPU
moderna, mas a afirmação de "2 por cidade" não vale mais e está corrigida aqui.

FPS não é medido aqui de propósito: a verificação roda em swiftshader (software), onde o
gargalo é o bloom e o número não diria nada sobre GPU real.

## Bancada

`bancada/` tem screenshots de verificação por Playwright contra o build de produção: visão
geral, foco em cidade, busca CTRL+K, foco em prédio e ESC. 0 erros de console em todos.

Verificação roda com WebGL por swiftshader:
`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`

## Indexar disco real

O botão INDEXAR PASTA (topo esquerdo) abre o seletor de diretório e monta a cidade a partir do
disco. Requer Chrome ou Edge — a File System Access API não existe no Firefox/Safari. É
limitação do protótipo web, não do produto: no app empacotado quem lê o disco é o Rust, sem
seletor nenhum.

Cadeia: `browserDirectory.ts` (varre) → `scan.ts` (dobra, puro) → `indexing.ts` (deriva) →
cidade. Só o primeiro elo é substituído quando o Tauri entrar.

Verificação da dobra contra uma árvore de verdade:

```
npx esbuild bancada/verificaDobra.ts --bundle --platform=node --format=esm --outfile=/tmp/v.mjs
node /tmp/v.mjs /caminho/da/pasta
```

Imprime cidades, truncamento e dependências detectadas, e checa invariantes: posições finitas
e sem colisão, alturas válidas, prédios dentro da plataforma, contagem coerente, e determinismo
(indexar duas vezes tem que dar exatamente o mesmo mundo).

## Rodar como aplicativo no Windows

O app roda numa **janela nativa servida por um host Python** (`host/`), não pelo Tauri.
Atalho `FileCity.lnk` na Área de Trabalho aponta pra `pythonw.exe host/desktop.py` — sem
console preto, ícone próprio, janela do sistema.

```
npm install
npm run build                 # gera dist/, que o host serve
python host/desktop.py        # abre a janela
```

Requer `flask` e `pywebview` no Python (ambos já instalados nesta máquina, Python 3.12).

### Por que não é o Tauri — e quando voltará a ser

O backend Rust em `src-tauri/` está escrito e é o desenho definitivo, mas **não compila
nesta máquina**: o **Smart App Control** do Windows 11 está ligado e impondo
(`VerifiedAndReputablePolicyState = 1`) e bloqueia a execução de binário sem assinatura.
Os scripts de build do Cargo são exatamente isso.

Medido, não deduzido: um `fn main(){println!("ok")}` compilado com `rustc` **não executa**
nem na pasta temporária do próprio usuário (`Permission denied`, os error 4551). Ou seja,
mesmo que o Cargo terminasse, o `FileCity.exe` gerado também seria bloqueado ao abrir.

O Smart App Control **não aceita exceção por programa** — é decisão de projeto da
Microsoft, não tem lista de permissão. O único interruptor é desligá-lo, e **isso é
irreversível no Windows 11**: uma vez desligado, só volta reinstalando o sistema.

Por isso o host Python. Numa máquina sem esse bloqueio, `npm run app:build` gera o
instalador `.msi`/`.exe` normalmente — o `src-tauri/` continua íntegro para isso. O ícone
já foi gerado (`src-tauri/icons/`).

### O corte de camada que tornou a troca barata

Trocar o backend inteiro — Rust nativo por host Python — **trocou um arquivo**:
`platform/tauriDisk.ts` → `platform/nativeDisk.ts`, mesmo contrato (volumes, lotes de
varredura, abrir no explorador), só mudando o transporte de IPC do Tauri para HTTP/SSE.
`classify.ts`, `ingest.ts` e `world.tsx` não sabem qual dos dois está embaixo.

## Países, cidades, prédios

```
País    = volume (C:, D:, pendrive)   — fronteira desenhada no chão
Cidade  = pasta que passou no corte   — plataforma
Prédio  = arquivo, skill, ou pasta agregada
```

O volume é a única fronteira deste mundo que não é convenção nossa: pasta é escolha humana,
projeto é heurística, mas volume é hardware — um arquivo está num disco OU no outro. Por isso
é desenhada como linha, não como plataforma: fronteira delimita, não sustenta.

### O corte de cidade

Um disco não tem lista de projetos, tem uma árvore de 10 a 15 níveis onde a maior parte não é
projeto nenhum. `platform/classify.ts` desce até achar uma unidade legível, nesta ordem:

1. **tem marcador** (`.git`, `package.json`, `Cargo.toml`, `.obsidian`, `*.sln`) → é cidade,
   independente do tamanho. Um monorepo de 50 mil arquivos continua sendo UM projeto.
2. **a subárvore cabe no teto** (3.000 arquivos) → é cidade e para de descer.
3. **atingiu profundidade 5** → cidade agregada.

O critério 1 antes do 2 é o que separa mapa útil de partição arbitrária: sem ele, um projeto
grande seria fatiado em dezenas de cidades pelos seus próprios subdiretórios.

Quando a cidade tem mais de 400 arquivos, as subpastas viram **prédios agregados** — altura do
total, contagem no painel. Agregar em vez de truncar importa: uma cidade que mostra 400 de 90
mil arquivos mente sobre a forma do projeto.

## Bancada

Três harnesses, todos rodando contra árvores de disco reais (não dados inventados):

```
npx esbuild bancada/verificaDobra.ts --bundle --platform=node --format=esm --outfile=/tmp/v.mjs
node /tmp/v.mjs /caminho          # pasta de projetos: agrupamento e dependências

npx esbuild bancada/verificaClassificacao.ts --bundle --platform=node --format=esm --outfile=/tmp/c.mjs
node /tmp/c.mjs /caminho          # disco inteiro: corte de cidade, cobertura, determinismo

npx esbuild bancada/verificaStreaming.ts --bundle --platform=node --format=esm --outfile=/tmp/s.mjs
node /tmp/s.mjs /caminho          # ritmo da ingestão progressiva
```

Medições contra `/usr` (80.637 arquivos): classificação 153ms, cobertura 100%, pior
reconstrução durante a varredura 155ms, 15,6% do tempo total em reconstrução.

### Host Python — medido em 2026-08-20 nesta máquina

| o quê | resultado |
|---|---|
| `list_volumes` | 3 volumes reais, com rótulo (`Orion-1`, `Orion-2`, `C:`) e capacidade |
| varredura do repo WAT | 4.707 arquivos · 3 lotes · 0,21s |
| varredura de `C:\Windows\System32` | 18.266 arquivos · 10 lotes · 0,88s |
| indexação de disco no navegador real | 420 mil arquivos de C:, cidade crescendo ao vivo, 0 erro de console |
| janela nativa | abre pelo atalho, sem console, WebGL renderiza no WebView2 |

Capturas em `bancada/host-*.png` e `bancada/janela-nativa.png`.

### Rodada de funcionalidades — medido em 2026-08-20/21

| o quê | resultado |
|---|---|
| espalhamento das cidades | 15 projetos reais, 0 colisão, posições finitas, **determinístico entre execuções** (`verificaDobra`) |
| travessia de diretório | 7 ataques bloqueados (`..`, relativo, vazio, volume inexistente), 3 caminhos legítimos passam |
| ler arquivo | binário disfarçado de `.md` recusado; >2 MB recusado com motivo; utf-8 lido e editável |
| salvar pela interface | conteúdo conferido **no disco** depois do salvamento |
| excluir pela interface | pede confirmação · cancelar não apaga · confirmar manda para a **lixeira** (achado na lixeira do Windows) |
| menus | 6 telas abrem, filtro reduz a lista, item leva a câmera ao alvo |
| arquivo real ponta a ponta | `A:/SteamLibrary/.../ProjectZomboid64.json` aberto com caminho absoluto, 31 linhas utf-8 |

Capturas em `bancada/feat-*.png`.

**Dois defeitos reais achados pela bancada, não por leitura:** o painel novo cobria os botões
do menu (dava para abrir uma tela e não para trocar de tela), e a confirmação "salvo" era
apagada pelo recarregamento no mesmo instante em que era criada — salvar funcionava e parecia
não ter feito nada.

### Rodada de movimentação e tráfego — medido em 2026-08-21

Navegação medida pelo **alvo numérico da câmera** (publicado em `window.__filecity` sob
`?diag`), nunca por comparação de telas: a cena nunca fica parada (partículas, naves, pulsos),
então o pixel mediria a animação e não a câmera. Foi essa troca de medidor que revelou os bugs.

| teste | resultado |
|---|---|
| arrastar move a câmera | ✅ (estava **quebrado** — ver o defeito do callback inline) |
| ESC sem seleção volta à visão geral | ✅ (era no-op: o usuário ficava preso no vazio) |
| Espaço = visão geral | ✅ (doc 04 pedia; não existia) |
| botão central sem seleção | ✅ (era no-op pelo mesmo motivo do ESC) |
| cerca elástica limita o afastamento | ✅ (231 unidades, antes ilimitado) |
| Espaço dentro de campo de texto não move a câmera | ✅ |
| mundo mudando não arranca a câmera de quem navega | ✅ (durante a indexação, cada lote reenquadrava) |
| selecionar voa mesmo depois de arrastar | ✅ |
| tráfego custa ~1 draw call | ✅ (73 → 74) |

**Cinco defeitos de movimentação corrigidos**, todos anteriores a esta rodada:

1. **Callback inline no `MapControls`** desconectava os controles a cada render — arrastar e
   rolar simplesmente não funcionavam, sem erro nenhum. É o bug de origem dos outros sintomas.
2. **ESC e botão "voltar" eram no-op sem seleção** — `clear()` não muda estado já nulo, o React
   descarta o render e a câmera nunca volta. Resolvido com um contador de reenquadramento.
3. **Interpolação dependente da taxa de quadros** (`delta * taxa`) — a mesma viagem ficava lenta
   a 30 Hz e brusca a 144 Hz. Trocada por decaimento exponencial.
4. **Zoom-alvo fora da faixa dos controles** travava a câmera para sempre num mundo grande:
   o alvo era inalcançável, "chegou" nunca acontecia e o quadro seguinte reescrevia a posição.
5. **Sem limite de panorâmica** — dava para arrastar até o vazio absoluto e perder toda
   referência (Lei XII).

## Ver e mexer no arquivo

O prédio selecionado abre um inspetor que **lê o conteúdo, edita e devolve ao disco** —
antes era só metadado.

| Ação | Comportamento |
|---|---|
| ver | texto carregado do disco; conta linhas e diz a codificação |
| editar/salvar | escreve em temporário e troca por `os.replace` (atômico) — falha no meio não trunca o original |
| ABRIR | programa padrão do sistema |
| NA PASTA | seleciona o arquivo no Explorer |
| RENOMEAR | recusa `\ / : * ? " < > \|` — separador transformaria renomear em mover |
| EXCLUIR | vai para a **lixeira** (`SHFileOperationW` + `FOF_ALLOWUNDO`), com confirmação (Lei XIX) |
| NOVO AQUI | cria arquivo vazio ou pasta ao lado; nunca sobrescreve (409 se o nome existe) |
| COPIAR CAMINHO | caminho absoluto na área de transferência |

**Só edita o que dá para salvar de volta inteiro.** Arquivo grande (>2 MB), binário ou fora
da lista de extensões de texto abre com o motivo, não com metade do conteúdo. Latin-1 abre
para ler mas não para escrever: salvar reconverteria para utf-8 e mudaria bytes que o usuário
nunca viu.

**Fronteira única de autorização** (`_resolver()` no host): recusa caminho relativo, `..` e
qualquer alvo fora dos volumes montados. Toda rota que toca disco passa por ela.

### A sessão de exploração (PROJETOS e ARQUIVOS)

Esses dois itens não abrem painel: abrem uma **sessão** que ocupa a faixa central e navega o
disco como o explorador do sistema — entra na pasta, sobe um nível, volta, avança, migalhas
clicáveis, duplo clique abre, `Backspace`/`Alt+←`/`Alt+→`, filtro e ordenação. Copiar essa
interação é Lei IV (familiaridade): inventar navegação nova aqui só faria reaprender o que já
se sabe. O que **não** é copiado é o visual — segue o mesmo vidro escuro do resto, porque a
cidade e a lista são duas leituras do mesmo mundo (Lei XXVIII), não dois produtos.

**PROJETOS** parte dos projetos indexados; **ARQUIVOS** parte dos volumes, como o "Este
Computador". Os dois existem porque a cidade só mostra o que coube nos tetos de legibilidade
(80 cidades por volume, 400 prédios por cidade) — sem a entrada pelos discos, boa parte do
disco ficava inalcançável pela interface.

⚠️ A sessão navega o **disco**, não o índice: cada pasta é lida na hora pelo host, então mostra
inclusive o que a cidade agregou.

Quatro defeitos achados aqui, todos por uso real e não por leitura:

| defeito | causa |
|---|---|
| migalha do volume não navegava (400 no console) | `B:` sem barra **não é caminho absoluto** no Windows — é relativo ao diretório atual daquele drive |
| botão "acima" morria a um passo do topo | a guarda contra caminho inválido simplesmente não fazia nada em vez de subir para `B:/` |
| ficha de projeto atravessava a sessão | as fichas ancoradas na cena têm `z-index` até 20; ordem de DOM não vence z-index explícito |
| campo de filtro com 300px de altura | `flex: 1` num container em coluna estica na VERTICAL |

### Menus

Os sete itens da barra lateral navegam — antes só CIDADE tinha tela e seis ficavam
desabilitados. PROJETOS/ARQUIVOS/SKILLS/CONEXÕES listam e filtram, e o item leva a câmera até
o alvo; ANÁLISES mostra a distribuição por extensão; CONFIGURAÇÕES tem opções que fazem
efeito (movimento reduzido, pulsos, fronteiras, fichas, e **quais volumes indexar**). Nenhuma
tela relê o disco: são recortes do mesmo mundo já indexado.

### O chão preenche a tela — e o que estava por trás disso

Afastar o zoom deixava uma faixa preta reta na metade de baixo da tela: parecia que o cenário
acabava. Eram **três** limites fixos brigando com uma vista que muda de escala:

1. **`near: 0.1` na câmera ortográfica.** Em ortográfica o corte é uma FATIA, não um cone — e
   essa fatia começava logo à frente da câmera. O chão é infinito e sobe na direção dela, então
   a parte mais próxima cruzava o plano e era cortada. Daí a faixa reta. Corrigido com
   `near: -2000`: alargar a fatia para trás não custa precisão, porque em ortográfica a
   profundidade é linear. ⚠️ **Efeito colateral revelador:** os draw calls de um mundo de 120
   cidades saltaram de 766 para 1038 e os triângulos de 201k para 299k — ou seja, o antigo
   `far: 400` também vinha **descartando cidades distantes** em silêncio. O corte não escondia
   só o chão.
2. **Desvanecimento da malha fixo em 95 unidades**, com a tela mostrando 500+ no zoom afastado.
   Agora sai da área visível.
3. **Névoa morrendo em 190 unidades** — tudo além virava a cor do vazio. Agora escala junto,
   mantendo a proporção original (70/190) para a atmosfera ter a mesma espessura relativa em
   qualquer zoom.

Mais duas decisões que vieram junto: a **célula da malha acompanha o zoom em potências de dois**
(célula fixa de 2 unidades virava 4 px e o chão cintilava — ruído, não superfície), e entrou uma
**vinheta**, porque com o chão preenchendo tudo a malha luminosa foi parar atrás do menu e o
texto ficou ilegível (Lei III). ⚠️ A vinheta nasceu invisível: `z-index: -1` num pseudo-elemento
a jogava para trás do canvas.

### Rodada de estradas e painéis — 2026-08-21

| bug | causa |
|---|---|
| painéis da direita cortados / LEGENDA fora da tela | a coluna rolava mas nada dizia isso; com 179 projetos numa janela de 829px o conteúdo (853px) transbordava. Agora os painéis dividem a altura e cada lista rola por dentro |
| metade do mundo por baixo dos painéis depois de indexar | volumes são lidos em série, o mundo cresce muito depois do 1º enquadramento, e quem tocasse na câmera nunca mais era reenquadrado. Agora reenquadra uma vez **ao fim da varredura** |
| fronteira do volume estourando a tela | `fitWorld` só media as cidades; a fronteira é desenhada com folga além delas |
| **zero estradas no disco real** | só nasciam de manifesto (`package.json`), que quase nenhuma pasta tem. Agora nascem da árvore de diretórios |

### Classe: o que a coisa é, separado de como ela está — 2026-08-21

Um disco real virava 80 plataformas idênticas: `C:/Windows` e a pasta do seu trabalho pediam a
mesma atenção. As quatro cores de estado (ciano/âmbar/vermelho/branco) já estavam gastas, então
não dava para pintar categoria com elas sem destruir as duas leituras.

A saída foi separar por **canal físico**, não inventar uma quinta cor — a extensão está gravada
como Lei X-b em [`docs/35`](../../docs/35_LEIS_DA_CIDADE.md):

| canal | onde | diz |
| --- | --- | --- |
| **luz emitida** | janelas, borda da plataforma, pulso, conexão | ESTADO |
| **matéria** | laje, halo no chão, aresta do prédio, faixa da lista | CLASSE |

Seis classes — trabalho, pessoal, comum, programa, sistema, descartável — com nível 0..5 e a
marca de **protegido**. A paleta mora em `domain/cityColors.ts` e é injetada como `--cls-*` no
boot: o CSS **não** repete hexadecimal, senão a legenda e o mapa divergiriam em silêncio.

O que mudou por causa disso:

- **Cor por prédio, dentro da cidade.** A geometria é fundida (1 material por cidade), então a
  cor foi para um **atributo de vértice** nas arestas — é o único lugar onde ela sobrevive à
  fusão. `node_modules` fica cinza ao lado do código verde-menta, sem ler um nome.
- **Nível vira brilho, nunca tamanho.** Tamanho já significa contagem de arquivos; mexer nele
  mentiria sobre o disco. Cache é grande e apagado, que é o que ele é.
- **Nível manda no layout.** A ordenação do espalhamento passou a ser importância → tamanho.
  Antes era só tamanho, e num disco real o centro do mundo ia para `C:/Windows/WinSxS`.
- **Prédios ordenados por classe** dentro da cidade — o agrupamento espacial já existe, falta
  desenhar a divisória (ver `docs/40`).
- **A legenda ensina os dois canais** e faz as vezes de censo: quantas cidades por classe.

No explorador: agrupamento por classe com cabeçalho e contagem, chips de filtro por classe,
faixa colorida por item, coluna **MODIFICADO** (que faltava e é por onde quase toda busca real
começa), selos de protegido / atalho / somente-leitura, botão de ocultos, paginação de 300 em
300, e **confirmação antes da lixeira apenas em item protegido** — confirmar tudo treina o
usuário a clicar SIM sem ler, que é o oposto do objetivo (Lei XIX).

Também entrou a **barra de endereço** (`Ctrl+L`, ou clique no vazio das migalhas) e o campo
"ir para um caminho" na tela de partida: indexar o disco inteiro só para abrir uma pasta que
você já sabe onde fica cobrava minutos por um gesto de segundos.

**O host passou a contar o que corta.** A listagem de pasta era fatiada em 500 itens **em
silêncio** — uma pasta de 3 mil mostrava 500 e afirmava, pela ausência de aviso, que era tudo.
Agora o teto é 5.000 e vêm `total` + `truncated`, mais `modified_ms` e os atributos do Windows
(oculto, sistema, somente-leitura, reparse point) por entrada.

**Dois defeitos meus, achados pela bancada e não por leitura:**

| defeito | causa |
|---|---|
| `B:/site/fonts/inter.woff2` classificado como **sistema** | `fonts`, `drivers` e `installer` estavam numa lista única testada até o 3º nível. São nomes genéricos que só significam sistema **dentro** de `C:/Windows` — onde já são pegos por herança. Virou duas listas: raiz do volume, e nomes inconfundíveis em qualquer nível |
| PROJETOS antes de indexar oferecia projetos de exemplo cujos caminhos não existem | a sessão não sabia distinguir mundo de exemplo de disco real; clicar dava 400 no console e lista vazia |

**Verificação** — `bancada/verificaClasses.ts` (22 casos fixos + distribuição em disco real) e
`bancada/medeCusto.ts` (custo de CPU por rebuild, sem navegador no meio):

| medida | resultado |
|---|---|
| casos fixos de classificação | 22/22 |
| `C:` — cobertura do vocabulário | **0,0%** caiu em "comum" (30 mil itens amostrados) |
| `B:` (disco de trabalho) | 61% trabalho · 25% descartável · 8% pessoal |
| explorador em `C:/` | 5 grupos, chips filtram 10→2, `Ctrl+L` navega, 0 erro de console |
| corte de cidade em `C:/Program Files` | 27.171 arquivos, cobertura 100%, todas as invariantes ok |

### Custo real, medido — 2026-08-21

| etapa | tempo | escala |
| --- | --- | --- |
| varredura de `C:` pelo host | **66 s** | 643.469 arquivos indexáveis · 9.720 arq/s |
| `classifyVolume` | **1.149 ms** | 826.864 arquivos (varredura crua, sem lista de ignorados) |
| `buildWorld` | 14 ms | 81 cidades |
| geometria de 81 cidades | 245 ms | 2.551 prédios |
| **um rebuild completo** | **≈ 1,4 s** | thread principal, interface parada |

O host **não** é o gargalo — ele entrega 643 mil arquivos indexáveis em pouco mais de um minuto. O gargalo é o
1,4 s de CPU que congela a interface a cada reconstrução, repetido durante a varredura inteira.
Plano de ataque ordenado em [`docs/40_MELHORIAS.md`](../../docs/40_MELHORIAS.md).

> **Medição que falhou, registrada de propósito:** cronometrar a indexação ponta a ponta pela
> interface estourou 10 min no Playwright. Esse número não mede o app — a bancada roda em
> renderização por software, onde 2.551 prédios dominam o relógio. Foi o motivo de existir o
> `medeCusto.ts`. **O tempo real na janela nativa NÃO FOI POSSÍVEL VALIDAR.**

### Terminal na pasta aberta — 2026-08-21

Botão TERMINAL na barra da sessão, ou **Ctrl+`** (a tecla do VS Code, que já está no dedo de
quem vai usar). Roda o comando **na pasta que está na tela** — o ganho não é ter um terminal,
é não precisar de `cd` até onde a interface já está.

Rota `POST /api/exec`, saída em **NDJSON** conforme sai. NDJSON e não SSE porque `EventSource`
só faz GET, e este precisa ser POST: POST com corpo JSON dispara verificação prévia entre
origens no navegador, e é isso que impede uma página qualquer de disparar comandos na porta
de loopback.

**Duas limitações reais, ditas em vez de escondidas:**

| limite | por quê | o que o app faz |
|---|---|---|
| não é interativo | sem PTY; `stdin` é fechado de propósito | reconhece REPL/editor **antes** de rodar e recusa com explicação, em vez de pendurar |
| `cd` não gruda | cada comando é um processo novo | `cd` foi interceptado e **navega o explorador** — terminal e lista andam juntos |

Também: `cls`/`clear` limpa, setas percorrem o histórico (persistido), teto de 5.000 linhas
com as excedentes **contadas e informadas**, e o botão PARAR usa `taskkill /T` — matar só o
interpretador deixaria os netos vivos, e um `npm install` continuaria baixando com o painel
já limpo. Ao fim de todo comando a pasta é relida: um comando que criou arquivo tem que
aparecer na lista, senão a interface passa a discordar do disco.

**Duas correções vindas de medição, uma delas contra o que eu tinha escrito:**

| achado | o que era |
|---|---|
| acento voltava quebrado | PS 5.1 e `cmd` escrevem **cp850** quando a saída vai para um cano. Resolvido decodificando com UTF-8 **estrito** primeiro e caindo na página OEM — nessa ordem, porque cp850 aceita qualquer byte e testá-la antes transformaria UTF-8 em mojibake silencioso |
| meu encanamento vazava no erro do usuário | `[Console]::OutputEncoding=…; <comando>` **funciona** para UTF-8 (medi: eu tinha escrito o contrário no primeiro comentário e corrigi), mas o PowerShell imprime o texto da invocação dentro de todo `Write-Error`. Separar por nova linha piorou: o erro passou a mostrar só o prefixo e a esconder o comando. Tirei o prefixo — o decodificador resolve sem ajuda do interpretador |

⚠️ **Limite que fica:** caractere fora da cp850 (travessão, aspas curvas, CJK) chega já perdido
do interpretador; nenhuma decodificação recupera. Português volta **byte a byte idêntico**
(verificado por comparação de pontos de código). Resolve-se com PowerShell 7, que escreve
UTF-8 por padrão — esta máquina só tem o 5.1.

### Portão da API — o que o terminal obrigou a fechar

O host mora numa porta de loopback que **qualquer processo local consegue varrer**, e passou a
executar código. Entraram duas travas em `/api/*`:

1. **Token de sessão** sorteado a cada abertura e injetado no `index.html` servido
   (`Cache-Control: no-store`). Vai no cabeçalho `X-FileCity-Token`, ou na query — só para o
   `EventSource` da varredura, que por especificação não aceita cabeçalho nenhum.
2. **`Host` precisa ser um literal de loopback.** Bloqueia *DNS rebinding*: um domínio do
   atacante que resolve para 127.0.0.1 faz o navegador tratar tudo como mesma origem, mas o
   `Host` continua sendo o domínio dele.

Isso protege **retroativamente** o que já existia: escrever e mandar arquivo para a lixeira
estavam abertos para quem descobrisse a porta desde o primeiro dia.

Todas as chamadas passam por `platform/api.ts` — espalhar o cabeçalho por doze `fetch`
garantiria esquecer um, e o sintoma seria um 403 solitário numa ação rara, meses depois.

Verificado: sem token **403**, token errado **403**, `Host` forjado **com token válido 403**,
token certo **200**.

### PROJETOS reorganizado — 2026-08-21

A grade única funcionava com quatro projetos de exemplo. Com os **oitenta** que um volume real
produz, virava parede de fichas iguais onde achar a sua é leitura, não reconhecimento.
Extraído para `ProjectPicker.tsx` e estruturado em três camadas:

- **Fixados** (★, persistidos) no topo — a resposta para "volto sempre nos mesmos três".
- **Recentes**, de graça: é só lembrar o que foi aberto.
- **Agrupamento** por **classe** (o quê) ou **volume** (onde), com ordenação por relevância,
  nome, tamanho ou data. Os dois eixos são legítimos e diferentes; qual serve depende da
  pergunta, então a escolha é do usuário.

A ficha passou a dizer **caminho, tamanho e data** — sem eles, dois projetos de nome parecido
em discos diferentes eram indistinguíveis. O caminho é cortado **pelo meio** no TypeScript, e
não pelo `text-overflow` do CSS, que apagaria justamente o fim (a parte que identifica).
A busca casa **nome e caminho**: procurar `10-projetos` é tão legítimo quanto procurar o nome.

Para isso a `City` ganhou `modifiedAt` e `approxBytes`, calculados uma vez em `buildWorld` —
derivar na hora de desenhar custaria varrer 400 nós × 80 cidades a cada render.
⚠️ `approxBytes` é **aproximação por construção** e está documentada como tal: numa cidade
truncada pelo teto de prédios, falta o que não virou prédio. Serve para ordenar e comparar,
não para afirmar "esta pasta ocupa X".

**Defeito meu, achado pela bancada:** o controle de agrupar/ordenar estava escondido abaixo de
seis projetos — ou seja, invisível no mundo de exemplo, onde nem eu nem a bancada o
exercitávamos. Uma linha de altura não paga perder descoberta e verificação.

**Verificado:** 4 fichas com caminho/estrela, fixar sobe o projeto e cria o grupo FIXADOS,
agrupar por volume troca os cabeçalhos, ordenar por nome fica alfabético, busca por caminho
casa, terminal abre por `Ctrl+\``, comando cria arquivo e **a lista se atualiza sozinha**,
acentos idênticos, `cd sub` navega os dois lados, REPL barrado antes de rodar, histórico na
seta, PARAR encerra em 0,5 s, terminal não cobre a lista, 0 erro de página.

### As sete frentes — 2026-08-21

#### 1. Três medidores que afirmavam sem medir

Este arquivo já escrevia, em `Hud.tsx`, que *um medidor que não mede é pior que um ausente,
porque ele afirma*. E fazia exatamente isso em três lugares:

| o que dizia | o que era | agora |
| --- | --- | --- |
| `ATIVIDADE 81%` + sparkline | dezesseis constantes literais em `telemetry.ts`, terminando em `0.81`. Dizia 81% em qualquer máquina, para sempre | % dos projetos mexidos nos últimos 7 dias, e a curva é arquivos por dia nos últimos 16, normalizada pelo pico |
| `SISTEMA · ONLINE` | texto cravado. Seguia garantindo que estava tudo bem com o host morto | consulta o host a cada 4 s: ONLINE / LENDO / SEM HOST / NAVEGADOR |
| `VER TODAS` | botão `disabled` — promessa de uma tela que não existia | expande o feed, e some quando não há o que expandir |
| `FLUXO DE DADOS: 10400 MB/s` | `dataRate` nunca foi I/O; a unidade era invenção | virou **ONDE ESTÁ O TRABALHO**, com contagem real de arquivos e a barra relativa |

Sem dado, a atividade mostra `—` e não `0%`: zero **afirma** que nada foi mexido, que é
diferente de não saber.

#### 2. A busca parava na cidade

`Ctrl+K` casava só nome, e o resultado levava a câmera até o prédio 3D — você achava o
arquivo e ganhava um prédio. Agora casa **nome e caminho** (procurar `10-projetos` é tão
legítimo quanto `main.tsx`), mostra o caminho no resultado, e o botão PASTA abre a sessão de
arquivos na pasta onde ele mora.

#### 3. O gargalo: a classificação saiu da thread da interface

Três mudanças que se somam, na ordem em que resolvem:

1. **Classificação incremental** (`VolumeIncremental` em `classify.ts`). A árvore de
   diretórios sobrevive entre lotes e os totais são somados na descida — `close()` deixou de
   existir. Antes, cada um dos 322 lotes do `C:` remontava os 826 mil arquivos do zero.
2. **Worker** (`workers/indexador.ts`). Ele é dono do `EventSource`, da árvore e do corte de
   cidade, e devolve o mundo **já classificado**. Mandar a lista crua só mudaria o lugar onde
   a interface trava.
3. **Geometria memoizada por assinatura de forma** (`city.shape`). Cada lote produzia arrays
   novos, então `useMemo(..., [city.nodes])` via identidade e as 179 cidades refaziam a
   geometria fundida a cada segundo. Agora só a que cresceu paga.

Mais o **cache do mundo classificado** (`/api/cache`): a próxima abertura mostra a cidade de
ontem em 490 ms e a varredura corrige por trás. ⚠️ Isso **não** acelera a varredura — sem o
journal de mudanças do NTFS, percorrer o diretório custa o que custa.

| medida | antes | depois |
| --- | --- | --- |
| travadas > 300 ms durante a indexação | 84 | **9** |
| travadas > 1 s | 65 | **3** |
| quando | espalhadas pela varredura toda | só nos 12 s iniciais, construindo o mundo |
| indexação completa dos 3 volumes | não terminou em 10 min | **44 s** (713.225 arquivos) |
| abertura seguinte | revarria tudo | **490 ms** |

> **Como isso foi medido, já que a bancada roda em renderização por software:** com um
> batimento de `setInterval(100ms)`, que é independente do renderizador. Se a thread principal
> travar 1,4 s classificando, o intervalo não dispara e o buraco aparece. FPS aqui mediria o
> SwiftShader, não o app.

#### 4. Tamanho de pasta

A coluna TAMANHO mostrava `—` para toda pasta. Rota `/api/size` com **orçamento de 1,5 s**:
o que não deu tempo volta marcado como incompleto e aparece com `+`. Um parcial exibido como
total seria pior que não medir. Botão TAMANHOS mede as visíveis **uma de cada vez** — todas
juntas viram tempestade de varreduras concorrentes no mesmo disco.

#### 5. Seleção múltipla e mover arrastando

Ctrl alterna, Shift estende da âncora, e as ações valem para a seleção inteira — em série,
porque dez exclusões simultâneas devolvem um erro genérico e uma de cada vez diz qual falhou.
Arrastar solta em pasta **ou em migalha** (é como se move para cima na árvore). Renomear é o
único que não vale em lote: dois arquivos não podem receber o mesmo nome.

Basta **um** item protegido na seleção para pedir confirmação — a alternativa seria apagar
nove e parar no décimo, com metade feita.

#### 6. Terminal

Detecta o **PowerShell 7** e prefere quando existe (escreve UTF-8 e resolve o limite da
cp850); com o 5.1 avisa o que se perde. Caminho impresso pelo comando virou **clicável** —
é o que liga o texto de volta ao espaço. E a ficha da cidade ganhou um botão `>_` que abre o
terminal na raiz do projeto, direto do mapa.

#### 7. Vigia de sistema de arquivos

`ReadDirectoryChangesW` por `ctypes`, um por volume, com agrupamento de 600 ms. A pasta aberta
recarrega sozinha quando alguém mexe nela por fora — um editor, um `git pull`, um download.
**Não** reindexa sozinho: a varredura custa 44 s e dispará-la porque um log mudou seria trocar
um problema por outro.

**Três defeitos meus, os três achados pela bancada e não por leitura:**

| defeito | causa |
| --- | --- |
| o vigia não via nada dentro de `Temp` | herdou a lista de exclusão da VARREDURA, que ignora `temp`. São perguntas diferentes: a varredura pergunta "vale virar cidade?", o vigia pergunta "alguém pode estar olhando isto agora?". Virou lista própria, só com os lugares que geram enxurrada |
| o vigia apagava os tamanhos já medidos | `carregar()` limpava o mapa a cada releitura, e o vigia relê a cada mudança no disco — um número que custou segundos sumia porque alguém salvou um arquivo ali. Agora só limpa quando a PASTA muda |
| o vigia não ligava sem indexar | estava amarrado a `fromDisk`, mas a sessão de arquivos navega por caminho digitado sem indexar nada. Listar volumes é instantâneo; passou a bastar isso |

E um quarto, no `ctypes`: `CreateFileW` sem `restype` declarado devolve `int` de 32 bits, e um
HANDLE de 64 bits chega **truncado**. Falha intermitente por natureza — só aparece quando o
sistema entrega um handle alto, e o sintoma seria "o vigia parou de funcionar hoje".

## Pendente

Metade desta lista foi fechada em 21/08 (ver "As sete frentes"). O que sobrou:

- **O backend Rust nunca foi compilado** — bloqueado pelo Smart App Control desta máquina.
  Numa máquina sem o bloqueio, espere ajustes de versão de crate (`sysinfo 0.32`) na primeira
  compilação.
- **As naves nunca foram vistas rodando na janela nativa** — a bancada roda em renderizador
  por software. Que elas se movem e custam ~1 draw call está medido; que ficam bonitas na GPU
  real, não.
- **LOD por distância.** Com muitos volumes, cidade distante ainda custa o mesmo que a de
  perto. É o próximo gargalo depois do que foi resolvido nesta rodada: as travadas que
  sobraram estão todas na construção inicial do mundo.
- **Desfazer o renomear.** A lixeira é a rede de segurança do apagar; renomear não tem
  nenhuma.
- **Ordenar clicando no cabeçalho.** As colunas existem e não são clicáveis; a ordenação mora
  num `select` separado.
- **Regras de classe editáveis** por um `classes.json` — hoje o vocabulário é palpite meu
  sobre um Windows típico, e a Lei II pede que dedução vire fato declarado quando o usuário
  puder declarar.
- **PowerShell 7 não está instalado aqui**, então a saída sem perda de caractere fora da
  cp850 **NÃO FOI POSSÍVEL VALIDAR** — só o caminho de detecção foi.
