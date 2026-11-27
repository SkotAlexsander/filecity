# FileCity

Um gerenciador de arquivos que desenha o seu disco como uma cidade isométrica. Cada projeto
vira um quarteirão, cada arquivo vira um prédio, e a altura do prédio é o tamanho do arquivo.

![A cidade montada a partir de um disco real](../capturas/01-cidade.png)

Isso aí em cima não é maquete. São os 713 mil arquivos dos três discos desta máquina, lidos
em 44 segundos e classificados em 179 projetos.

---

## Por que isso existe

O explorador do Windows mostra quarenta pastas com o mesmo ícone amarelo. Quatro são suas.
As outras trinta e seis são do sistema, de programas instalados, ou cache que se reconstrói
sozinho. Ele não distingue nenhuma delas, e você aprende a distinguir de cabeça, pasta por
pasta, ano após ano.

O FileCity tenta responder três coisas que uma lista de nomes não responde:

- **O que é isso?** Cada pasta e arquivo recebe uma classe — trabalho, pessoal, comum,
  programa, sistema ou descartável — e a classe vira cor.
- **Onde está o peso?** Altura de prédio é tamanho de arquivo, em escala logarítmica. Um
  vídeo de 2 GB não some ao lado de um `.ts` de 4 KB, e nem vira uma agulha atravessando a
  tela.
- **O que mudou?** O brilho das janelas é a idade do arquivo. Projeto parado há um ano fica
  apagado sem sumir do mapa.

Não é um brinquedo de visualização. Dá para abrir, editar, renomear, mover, mandar para a
lixeira e rodar comando — sem sair do app.

---

## Como rodar

Precisa de **Windows**, **Python 3.10+** e **Node 20+**. Depois disso:

```powershell
git clone https://github.com/SkotAlexsander/filecity.git
cd filecity
powershell -ExecutionPolicy Bypass -File iniciar.ps1
```

O script confere o que falta, instala as duas dependências do Python, compila a interface e
abre a janela. Rodar de novo é seguro: cada passo checa antes de agir, e se estiver tudo no
lugar ele só abre o app.

Na primeira vez o `npm install` demora. Depois disso, abrir leva menos de um segundo.

**Se preferir na mão:**

```powershell
cd apps/desktop
npm install
npm run build
pip install -r host/requirements.txt
cd host
python desktop.py
```

O app abre com um mundo de exemplo. Clique em **INDEXAR DISCOS** para ler os seus. A partir
da segunda vez ele abre direto no que leu por último — o mundo classificado fica em cache, e
a varredura roda por trás corrigindo.

---

## O que dá para fazer

### Achar as coisas

`Ctrl+K` busca por nome **e por caminho**, então procurar `10-projetos` funciona tão bem
quanto procurar `main.tsx`. Cada resultado leva a câmera até o prédio, e o botão PASTA abre a
pasta onde ele mora.

![Escolha de projeto com fixados e agrupamento](../capturas/03-projetos.png)

Com 179 projetos indexados, uma grade de fichas iguais não serve. Os que você fixa ficam no
topo, os recentes vêm logo abaixo, e o resto agrupa por classe ou por volume — você escolhe.
A ficha traz caminho, tamanho e data, porque dois projetos de nome parecido em discos
diferentes são indistinguíveis sem isso.

### Navegar como você já sabe

![Explorador com classes, tamanho de pasta e datas](../capturas/04-arquivos.png)

Voltar, avançar, subir, migalhas clicáveis, duplo clique, `Backspace`, `Alt+←`, `Ctrl+L` para
digitar o caminho. Nada disso é invenção minha: é a interação do explorador do sistema,
copiada de propósito. Inventar uma navegação nova aqui só faria você reaprender o que já
sabe.

O que ele acrescenta é a **classe** — a lista agrupa por ela, e os chips no topo respondem
"desta pasta, quanto é descartável?" antes de você ler um nome. Seleção múltipla com Ctrl e
Shift, arrastar para mover, e a coluna TAMANHO funciona para pasta também (aquilo que o
explorador do Windows nunca fez).

### Rodar comando sem sair

![Terminal na pasta aberta](../capturas/05-terminal.png)

**Ctrl + \`** abre um terminal **na pasta que está na tela**. O ganho não é ter um terminal — é
não precisar de `cd` até onde a interface já está. Quando o comando termina, a lista relê
sozinha, então um arquivo criado pelo comando aparece na hora.

Duas coisas que ele **não** faz, e diz isso antes de você descobrir sozinho:

- **Não é interativo.** Cada comando é um processo novo com a entrada fechada. REPL sai
  vazio, `vim` travaria — então ele reconhece esses casos e recusa com explicação, em vez de
  pendurar.
- **`cd` não gruda**, porque o processo seguinte nasceria na pasta antiga de qualquer jeito.
  Em vez de fingir, o `cd` foi ligado ao explorador: ele navega a lista. Terminal e pasta
  andam juntos.

---

## Como ele decide o que é o quê

Seis classes, com nível de importância de 0 a 5:

| Classe | O que é | Protegido |
| --- | --- | --- |
| **Trabalho** | código, projetos, o que você constrói | não |
| **Pessoal** | documentos, fotos, downloads | não |
| **Comum** | sem sinal forte de origem | não |
| **Programa** | de um programa instalado | sim |
| **Sistema** | do Windows | sim |
| **Descartável** | cache e build: some sem dor, volta sozinho | não |

A ordem das regras é a regra. Descartável ganha de tudo, porque `node_modules` **dentro** de
um projeto é descartável e não trabalho. Nome de pasta do sistema só vale perto da raiz do
volume — `C:/Windows/Fonts` é sistema, `B:/site/fonts` não é.

Isso é **inferência, não certeza**, então nunca bloqueia nada. No máximo pede confirmação
antes de mandar para a lixeira algo protegido. Cada item carrega o motivo pelo qual caiu na
classe, visível ao passar o mouse: dedução sem motivo auditável é adivinhação.

O nível de importância vira **brilho**, nunca tamanho. Tamanho já significa contagem de
arquivos, e mexer nele mentiria sobre o disco. Uma pasta de cache é grande e apagada, que é
exatamente o que ela é.

---

## O que ele não faz

Prefiro dizer antes de você descobrir:

- **Só Windows.** O host usa `ReadDirectoryChangesW`, `SHFileOperationW` e a API de volumes
  do Windows direto por `ctypes`. Nada disso tem equivalente portável.
- **A varredura leva o tempo que leva.** 44 segundos para 713 mil arquivos aqui. O cache faz
  a abertura seguinte ser instantânea, mas percorrer o diretório continua custando o que
  custa — sem o journal de mudanças do NTFS não dá para pular.
- **Caractere fora da cp850 se perde na saída do terminal**, se você só tiver o PowerShell
  5.1. Travessão, aspas curvas e alfabetos não latinos viram `?`. Ele detecta e prefere o
  PowerShell 7 quando existe, que escreve UTF-8 e resolve.
- **A cidade corta em 80 projetos por volume e 400 prédios por projeto.** Acima disso ela
  agrega em vez de truncar, e diz que agregou. A lista de arquivos, essa mostra tudo — ela lê
  o disco na hora, não o índice.
- **Nunca rodou fora desta máquina.** Se quebrar na sua, abra uma issue com o que apareceu.

---

## Números, medidos

Contra os três discos desta máquina (Windows 11, 16 GB de RAM), não estimados:

| | |
| --- | --- |
| Arquivos indexados | 713.225 em 3 volumes |
| Varredura completa | 44 s |
| Abertura seguinte, pelo cache | 490 ms |
| Travadas da interface acima de 1 s durante a indexação | 3 (eram 65) |
| Custo de uma reconstrução, disco cheio | 1,4 s → fora da thread da interface |

Aquele "eram 65" é o antes e depois de mover a classificação para um Web Worker e memoizar a
geometria por assinatura de forma. A medição está em `apps/desktop/bancada/medeCusto.ts`, se
quiser conferir na sua máquina.

---

## Como está montado

```text
apps/desktop/
├── src/
│   ├── domain/       o mundo: classes, cores, layout, derivação da cidade
│   ├── platform/     a fronteira com o disco (host, classificação, ingestão)
│   ├── workers/      indexador: varre e classifica fora da thread da interface
│   ├── 3d/           cena, câmera, geometria fundida, conexões
│   └── components/   o HUD 2D sobre a cena
├── host/             servidor Python: volumes, varredura, arquivos, terminal, vigia
├── bancada/          medições e verificação por navegador real
└── src-tauri/        backend Rust — íntegro, mas ver abaixo
```

**Por que Python e não Tauri.** O projeto nasceu com um backend em Rust, que está inteiro em
`src-tauri/` e nunca compilou aqui: o Smart App Control do Windows 11 desta máquina bloqueia
binário sem assinatura, e os scripts de build do Cargo são exatamente isso. Não existe lista
de exceção por programa, e desligar o recurso é irreversível no Windows 11. Troquei por um
host em Flask com o mesmo contrato.

O que essa troca custou foi **um arquivo** — `tauriDisk.ts` virou `nativeDisk.ts`. O resto do
código não sabe qual está embaixo. Foi a melhor coisa que esse projeto me ensinou: quando há
risco de plataforma, é o corte de camada que decide se a virada custa uma tarde ou uma
reescrita.

---

## Origem

O projeto nasceu de uma especificação de 37 documentos que recebi pronta. Ela **não está
neste repositório** porque não é minha para redistribuir.

O que ficou é o que eu escrevi:

- [`docs/35_LEIS_DA_CIDADE.md`](35_LEIS_DA_CIDADE.md) — a constituição de comportamento
  do produto. Curiosidade: ela era citada umas cinquenta vezes pelos outros 36 documentos e
  **não veio na pasta**. Reconstruí 26 das 28 leis por citação cruzada; as duas que não tinham
  citação nenhuma foram decididas em vez de chutadas.
- [`docs/40_MELHORIAS.md`](40_MELHORIAS.md) — o que eu atacaria a seguir, em ordem de
  impacto medido, com o que eu **não** faria e por quê.

---

## Licença

MIT. Faça o que quiser, sem garantia nenhuma.
