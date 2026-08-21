# 40 — Melhorias: o que medi, o que atacaria, e em que ordem

> Escrito em 21/08/2026, depois de instrumentar o app contra os discos reais desta máquina.
> Tudo que tem número aqui foi **medido**. O que não foi, está marcado como tal.
>
> **Fechado em 21/08/2026 — as sete frentes foram feitas.** Este documento vira histórico do
> raciocínio: o que estava aqui como plano está no ar, e o que restou mudou de ordem.
>
> | item | estado |
> | --- | --- |
> | 2.1 classificação fora da thread principal | feito — Web Worker |
> | 2.2 classificação incremental | feito — `VolumeIncremental` |
> | 2.3 cache com `mtime` | feito de outro jeito: cache do **mundo classificado**, não da lista crua. Ver a nota abaixo |
> | 2.4 geometria só do que mudou | feito — assinatura `city.shape` |
> | 2.5 adiar o `postprocessing` | **não feito** — sobrou como o item mais barato ainda aberto |
> | 3.1 tamanho de pasta | feito — `/api/size` com orçamento de 1,5 s |
> | 3.2 mapa de espaço por classe | **não feito** |
> | 3.3 seleção múltipla e lote | feito |
> | 3.4 mover arquivo | feito — arrastar para pasta ou migalha |
> | 3.5 busca recursiva | parcial: a busca do topo casa caminho, mas ainda olha o índice |
> | 3.6 ordenar pelo cabeçalho | **não feito** |
> | 3.7 desfazer o renomear | **não feito** |
> | 3.8 regras de classe editáveis | **não feito** |
> | 4.1 watcher | feito — `ReadDirectoryChangesW` |
> | 4.2 bairros por classe | **não feito** |
> | 5.1 PowerShell 7 | feito na detecção; ⚠️ **não validado**, o 7 não está instalado aqui |
> | 5.1 caminho clicável no terminal | feito |
> | 5.1 terminal na cidade | feito — botão `>_` na ficha |
>
> **Sobre o 2.3, que mudou de forma:** a ideia era diferenciar por `mtime` para pular a
> varredura. Não dá — `os.scandir` já entrega o `stat` de graça no Windows, então o custo é
> percorrer o diretório, e pular isso exigiria o journal de mudanças do NTFS. O que o cache
> resolve é a **espera**: a cidade de ontem aparece em 490 ms e a varredura corrige por trás.
>
> **Resultado medido:** travadas de interface acima de 1 s durante a indexação caíram de **65
> para 3**, e a varredura completa dos três volumes passou a terminar em **44 s**.

---

## 1. O que a instrumentação mostrou

| Medida | Valor | Como foi medido |
| --- | --- | --- |
| Arquivos em `C:`, varredura crua | **826.864** | `bancada/medeCusto.ts` (sem lista de ignorados) |
| Arquivos em `C:` que o host entrega | **643.469** | `/api/scan` — a diferença são os caminhos ignorados |
| Varredura de `C:` pelo host Python | **66 s** · 9.720 arq/s | SSE de ponta a ponta contra `/api/scan` |
| Varredura de `C:/Program Files` (cache quente) | 0,8 s · 35.800 arq/s | idem |
| `classifyVolume` com 826 mil arquivos | **1.149 ms** | `bancada/medeCusto.ts` |
| `buildWorld` | **14 ms** | idem |
| Geometria 3D de 81 cidades / 2.551 prédios | **245 ms** | idem |
| **Custo de UM rebuild, disco cheio** | **≈ 1,4 s** | soma das três, thread principal |
| Bundle de produção | 1,29 MB (357 KB gzip) | `vite build` |
| Draw calls, mundo de exemplo | 71 | `?diag` |

**A leitura que importa:** o host não é o gargalo. Ele entrega 643 mil arquivos indexáveis em
pouco mais de um minuto. O gargalo é o **1,4 s de CPU na thread principal a cada
reconstrução** — e ela se repete durante a varredura inteira. Cada uma dessas reconstruções é
um congelamento visível.

> Uma nota honesta sobre a medição que **falhou**: tentei cronometrar a indexação completa pela
> interface com Playwright e estourei 10 minutos sem terminar. Esse número **não** mede o app —
> a bancada roda em renderização por software (SwiftShader), onde 2.551 prédios já dominam o
> relógio. Foi por isso que escrevi `medeCusto.ts`, que mede a CPU sem navegador no meio.
> **O tempo real de indexação ponta a ponta na janela nativa NÃO FOI POSSÍVEL VALIDAR.**

---

## 2. Otimização — em ordem de impacto medido

### 2.1 Tirar a classificação da thread principal *(o maior ganho, de longe)*

1.149 ms dos 1,4 s do rebuild são `classifyVolume`. Isso roda com a interface parada: durante a
varredura de `C:`, a cidade congela por mais de um segundo, repetidamente. Um Web Worker resolve
sem mudar uma linha de regra — `classifyVolume` já é uma função pura sobre um array.

**Custo:** o array de arquivos precisa atravessar a fronteira do worker. Com 826 mil registros
isso não pode ser cópia estrutural; tem que ser buffer transferível (`ArrayBuffer`), o que
obriga a serializar `ScannedFile` para colunas. É a parte trabalhosa — e é onde mora o risco.

### 2.2 Classificar de forma incremental

Hoje **cada lote reclassifica o disco inteiro do zero**: a árvore de diretórios é remontada com
todos os arquivos acumulados. Foram 322 lotes só no `C:`. O trabalho total é quadrático no
número de lotes, e é desperdício puro — o lote novo não muda a classificação do que já entrou.

Manter a `DirNode` viva entre lotes e inserir só o incremento troca "O(n) por lote" por
"O(tamanho do lote)". Sozinho, isso provavelmente elimina a necessidade do item 2.1 durante a
varredura — mas não durante o `reindex`, então os dois se somam.

### 2.3 Cache em disco com `mtime`

Toda abertura do app revarre tudo. São 66 s de `C:` que na esmagadora maioria das vezes
descobrem exatamente o que já se sabia. Um SQLite com `(path, size, mtime)` transforma a
segunda abertura numa comparação de `mtime` por diretório: instantâneo para o que não mudou.

É também o pré-requisito do item 4.1 (watcher) — sem um estado persistido, não há o que
atualizar incrementalmente.

### 2.4 Reconstruir a geometria só das cidades que mudaram

245 ms remontam a geometria das **81** cidades mesmo quando o lote tocou uma. `buildCityGeometry`
já é memoizado por `city.nodes`, mas `buildWorld` devolve arrays novos a cada rebuild, então a
identidade sempre muda. Uma assinatura estável por cidade (hash dos ids + tamanhos dos nós)
faria 80 das 81 pularem o recálculo.

### 2.5 Adiar o `postprocessing`

1,29 MB de bundle, e o `@react-three/postprocessing` (Bloom) é a única peça que não precisa
existir no primeiro quadro. `React.lazy` no efeito, ligando-o depois do primeiro render, corta
uma fatia grande do carregamento inicial sem mudar o resultado visual.

---

## 3. Organização e leitura — continuando o que entrou nesta sessão

### 3.1 Tamanho de pasta *(a pergunta que a interface ainda não responde)*

A coluna TAMANHO mostra `—` para toda pasta. Mas "o que está comendo meu disco" é a pergunta
número um de qualquer gerenciador de arquivos, e ela só se responde com tamanho recursivo.

Já temos metade do caminho: o índice conhece o total de bytes de cada subárvore
(`DirNode.totalBytes`). Falta ligar o explorador ao índice para as pastas já varridas, e
calcular sob demanda (em background, com cache) para as que não estão.

### 3.2 Mapa de espaço por classe

Com o tamanho de pasta em mãos, uma faixa proporcional por classe no topo da sessão responde de
relance: *"desta pasta, 78% é descartável"*. Hoje os chips já dão a **contagem** por classe — o
que engana quando 3 mil arquivos pequenos convivem com um vídeo de 8 GB.

### 3.3 Seleção múltipla e ação em lote

Shift+clique e Ctrl+clique, com as ações valendo para a seleção inteira. É o gesto mais básico
de um gerenciador de arquivos e hoje simplesmente não existe: dá para mandar um item por vez
para a lixeira. Combinado com o filtro por classe, vira o caso de uso forte —
*filtrar "descartável", selecionar tudo, lixeira*.

### 3.4 Mover arquivo

Renomear no lugar existe; **mover não**. Sem isso o explorador é somente-leitura para a operação
mais comum de organização. Precisa de arrastar-e-soltar sobre a migalha e sobre a pasta na
lista — e, no backend, de uma rota `/api/move` com a mesma validação de `_resolver`.

> **Nota de 21/08:** o terminal cobre isto por escrito (`Move-Item a b` funciona, e a lista se
> atualiza sozinha ao fim do comando). Não substitui o gesto — arrastar continua sendo o jeito
> certo de mover um arquivo que você está **vendo** —, mas tira a urgência: hoje é possível
> mover sem sair do app. O mesmo vale para 3.3: `Remove-Item *.tmp` já é uma ação em lote.

### 3.5 Busca recursiva

O campo de filtro só olha a pasta aberta. Buscar em profundidade dentro da sessão (com o
`Ctrl+K` do topo já existente) fecha o ciclo entre "vejo a cidade" e "acho o arquivo".

### 3.6 Ordenar clicando no cabeçalho

As colunas NOME / CLASSE / MODIFICADO / TAMANHO estão lá e não são clicáveis; a ordenação mora
num `select` separado. Clicar no cabeçalho é o gesto que todo mundo já tem no dedo (Lei IV).

### 3.7 Desfazer o renomear

A lixeira é a rede de segurança do apagar (Lei XIX). Renomear não tem nenhuma. Uma pilha de
desfazer em memória para renomear/criar/mover — sem persistir, só na sessão — já cobre o erro
que realmente acontece, que é o dedo errado no segundo seguinte.

### 3.8 Regras de classe editáveis

`domain/classes.ts` acerta bem nesta máquina (0,0% caiu em "comum" no `C:`, 6,4% no `B:`), mas o
vocabulário é meu palpite sobre um Windows típico. Um `classes.json` no projeto — *"`D:/clientes`
é trabalho"*, *"`E:/renders` é descartável"* — transforma inferência em fato declarado pelo
usuário, que é exatamente o que a Lei II pede.

---

## 4. Aprofundar o mundo

### 4.1 Watcher de filesystem

A cidade é uma fotografia. Um arquivo salvo depois da varredura não aparece até reindexar tudo.
`ReadDirectoryChangesW` no host, empurrando eventos pelo mesmo SSE que já existe, faz o prédio
nascer aceso enquanto você trabalha — e é o que separa "visualizador de disco" de "cidade viva".

### 4.2 Bairros por classe dentro da cidade

Os prédios **já** são ordenados por classe (mudou nesta sessão), então o agrupamento espacial
existe. Falta desenhá-lo: uma divisória fina na laje separando os quarteirões, com o nome da
classe rente ao chão. Custo baixo, ganho de legibilidade alto — vira planta baixa.

### 4.3 Linha do tempo

Uma régua de datas que, arrastada, acende só o que foi modificado até ali. "Como estava meu disco
em março" vira um gesto. Todo o dado necessário (`modifiedAt` por nó) já está no índice.

### 4.4 Tráfego seguindo atividade real

As naves hoje voam por rotas semeadas — bonito e honesto enquanto é declarado, mas mudo. Ligadas
ao watcher, elas passariam a sair da pasta que acabou de mudar. Aí o movimento vira informação
(Lei XIII) em vez de ornamento.

### 4.5 Atmosfera como diagnóstico

Lei IX diz que a atmosfera é informação, e hoje ela é constante. Disco quase cheio poderia
carregar a névoa; muitos conflitos poderiam avermelhar o horizonte. Precisa de mão leve: o risco
é virar decoração ansiosa.

---

## 5. O que eu **não** faria

- **Uma sétima cor de classe.** Seis já está no limite do que se distingue de relance sobre
  fundo quase preto. A sétima não acrescenta informação — dilui as outras seis.
- **Liberar a rotação da câmera.** A memória espacial das Leis VII/VIII depende de o mundo estar
  sempre no mesmo ângulo. Rotação é o pedido que sempre aparece e que sempre destrói isso.
- **Animar a entrada de cada cidade durante a varredura.** Com 81 cidades nascendo, a tela vira
  ruído no exato momento em que o usuário está tentando entender o que apareceu.
- **Deixar a classe bloquear uma ação.** Ela é inferência (Lei II). Pode avisar e pedir
  confirmação; recusar seria um gerenciador que se acha dono do disco do usuário.

---

## 5.1 O que o terminal abriu — e o que ele cobra

Entrou em 21/08 e muda o que a API do host pode fazer: de mexer em arquivo para **executar
código**. Isso trouxe o portão (token + trava de `Host`) e três frentes novas:

- **PowerShell 7.** O 5.1 escreve cp850 no cano, então travessão, aspas curvas e qualquer
  caractere fora do latim-1 se perdem antes de chegar aqui. Detectar o `pwsh` e preferi-lo
  quando existir resolve de vez, e é barato.
- **Terminal também na cidade.** Hoje ele só existe dentro da sessão de pastas. Um comando na
  raiz do projeto selecionado, sem abrir a lista, fecharia o ciclo com o mapa.
- **Saída clicável.** Um caminho impresso pelo comando deveria ser navegável com um clique —
  é o que liga o texto de volta ao espaço.

O que eu **não** faria: PTY de verdade (via `pywinpty`). Traz dependência binária nova para
uma máquina onde o Smart App Control já barra binário sem assinatura, e resolveria só o caso
do REPL — que é justamente o que se faz no terminal do sistema.

## 6. O que NÃO FOI POSSÍVEL VALIDAR

- **Tempo de indexação ponta a ponta na janela nativa.** A bancada roda em renderização por
  software e estourou 10 min; o custo de CPU medido sugere ~80 s para o `C:`, mas isso é conta,
  não medição.
- **FPS com o disco inteiro indexado, em GPU real.** Mesma causa.
- **As naves rodando na janela nativa.** Continua sem verificação desde a sessão anterior.
- **Comportamento com disco de rede ou drive removível.** Não há nenhum montado nesta máquina.
