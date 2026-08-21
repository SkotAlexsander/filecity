# FILECITY — LEIS DA CIDADE

> **Status: reconstruído e confirmado (2026-08-20).** Os outros 36 documentos citam este
> arquivo ~50 vezes como fonte canônica, mas ele não veio na documentação recebida. As 27
> leis com citação real (I–XXIV, XXVI–XXVIII) foram reconstruídas a partir das próprias
> citações — não inventadas. A Lei X (mapeamento de cor) e a Lei XXV (o único buraco real
> na numeração, nunca citada em lugar nenhum) foram fechadas com o usuário nesta sessão.

## Lei Suprema
A cidade é uma ferramenta a serviço do usuário — nunca um fim em si mesma, nunca
vigilância invisível, nunca um jogo obrigatório. *(fontes: `01`, `23`, `32`)*

## I — Fonte da Verdade
O filesystem real e o banco de dados são as únicas fontes da verdade. A cidade 3D é
sempre representação, nunca origem. Se o índice for perdido, o filesystem permanece
recuperável. *(`06`, `07`, `30`)*

## II — Inferência Distinguível em Relações
Toda relação inferida pela IA deve ser visualmente distinguível de uma relação
confirmada pelo usuário. *(`15`)*

## III — Legibilidade Acima de Tudo
Nenhum efeito visual, som, densidade de conexões ou volume de arquivos pode comprometer
a leitura do espaço ou a performance. Arquivos individuais nunca competem com a leitura
do distrito. *(`03`, `15`, `16`, `18`, `34`)*

## IV — Presença Reflete Dados
Presença visual (tamanho, altura, destaque) deriva da importância estrutural real dos
dados — nunca de estética arbitrária. *(`03`, `19`)*

## V — Hierarquia Espacial Canônica
Workspace → Distrito → Projeto → Pasta → Arquivo é a única hierarquia espacial. Nenhum
outro documento a redefine. *(`00`, `01`, `17`)*

## VI — Discrição das Relações Fracas
Relações fortes podem virar proximidade, pontes ou linhas; relações fracas permanecem
discretas. *(`15`)*

## VII — Estabilidade de Layout
Mudanças pequenas na estrutura de dados não reorganizam o mundo inteiro. O layout evita
mudanças globais desnecessárias. *(`05`, `17`, `28`)*

## VIII — Memória Espacial
Uma entidade posicionada preserva sua posição. A mesma estrutura de dados produz uma
cidade semelhante após reiniciar — seed derivada de IDs persistentes, nunca aleatória a
cada carga. *(`01`, `05`, `17`)*

## IX — Atmosfera é Informação
Neblina, luz, densidade e clima comunicam o estado real dos dados; nunca decoram sem
significado. *(`16`, `18`)*

## X — Semântica de Cor e Luz
Fonte única de significado de cor/luz em toda a cidade. Paleta de acentos (`03`:
ciano/âmbar/vermelho/branco), confirmada contra os conjuntos de estado de `07`, `16`,
`27`, `10`/`33`:

| Cor de acento | Significado | Estados que cobre |
|---|---|---|
| Ciano | Atividade normal, selecionado, em sincronia | ACTIVE, SYNCED, Selected, Focus |
| Âmbar | Atenção, em progresso, mudança pendente | BUSY, CHANGED, INDEXING, UPLOADING/DOWNLOADING, Loading, Warning |
| Vermelho | Erro, conflito, bloqueio, ação destrutiva | WARNING(crítico)/MISSING, CONFLICT, ACCESS_DENIED, ERROR |
| Branco | Neutro, destaque momentâneo, hover | Normal, Hover, OVERVIEW |

Estados `CALM`, `ARCHIVED`, `OFFLINE` (`16`) e `Disabled` (`10`) ficam sem acento —
apagados/dessaturados, coerente com "zona de baixa atividade" (`00`) e Lei XI.

### X-b — O segundo canal: CLASSE *(acrescentado em 21/08/2026)*

A lei acima resolve **como a coisa está**. Não tinha resposta para **o que a coisa é** —
e sem isso um disco real vira 80 plataformas idênticas onde `C:/Windows` e a pasta do seu
trabalho pedem a mesma atenção. As quatro cores de estado já estão gastas; usá-las
também para categoria destruiria as duas leituras de uma vez.

A saída não é uma quinta cor. É separar por **canal físico**:

| Canal | Onde aparece | O que diz |
| --- | --- | --- |
| **LUZ EMITIDA** | janelas acesas, borda da plataforma, pulso, linha de conexão | ESTADO (a tabela acima) |
| **MATÉRIA** | laje da plataforma, halo no chão, aresta do prédio, faixa e rótulo na lista | CLASSE (a tabela abaixo) |

Funciona porque os dois nunca ocupam o mesmo pixel: a laje é superfície fosca, a emissão
é luz por cima dela. Um arquivo em conflito dentro de uma cidade de sistema fica vermelho
aceso sobre base violeta, e as duas informações continuam legíveis.

| Classe | Cor | O que é | Protegido |
| --- | --- | --- | --- |
| Trabalho | verde-menta `#3ddc97` | código, projetos, o que você constrói | não |
| Pessoal | rosa `#f472b6` | documentos, fotos, downloads | não |
| Comum | azul-aço `#7f9bbd` | sem sinal forte de origem | não |
| Programa | azul `#5b9dff` | de um programa instalado | **sim** |
| Sistema | violeta `#a78bfa` | do Windows — mexer quebra a máquina | **sim** |
| Descartável | cinza `#4a5568` | cache e build: some sem dor, volta sozinho | não |

Três regras que vêm junto:

1. **Cor de classe é dessaturada em relação à de estado.** Estado grita; classe é o tom
   da parede. Se as duas brilharem igual, o mapa vira arco-íris e volta a não dizer nada.
2. **O nível de importância (0–5) vira BRILHO, nunca tamanho.** Tamanho já significa
   contagem de arquivos e mexer nele mentiria sobre o disco. Uma pasta de cache é grande
   e apagada — que é exatamente o que ela é.
3. **A classificação é INFERÊNCIA (Lei II) e por isso jamais bloqueia.** No máximo pede
   confirmação antes de uma ação destrutiva (Lei XIX). Cada item carrega o motivo pelo
   qual caiu na classe, visível no `title` — dedução sem motivo auditável é adivinhação.

Implementação: `src/domain/classes.ts` (regras), `src/domain/cityColors.ts` (paleta e
injeção das variáveis CSS — **fonte única**, o CSS não repete hexadecimal),
`bancada/verificaClasses.ts` (casos fixos + distribuição em disco real).

## XI — Persistência do Inativo
Áreas de baixa atividade ficam discretas — nunca desaparecem. *(`16`)*

## XII — Wayfinding
O usuário nunca deve se perder. É sempre possível saber onde está e como voltar.
*(`04`, `10`)*

## XIII — Motion com Propósito
Toda animação comunica contexto real; nunca é ornamento. *(`04`, `20`)*

## XIV — Acessibilidade e Controle do Movimento
Todo movimento de câmera pode ser reduzido, tornado instantâneo ou interrompido a
qualquer momento pelo usuário. Áudio é controlável e pode ser desligado por completo.
*(`04`, `10`, `20`, `34`, `37`)*

## XV — IA Observa Antes de Agir
A IA analisa o estado real dos dados antes de sugerir ou agir. *(`09`, `22`)*

## XVI — Decisão é do Usuário
A IA não tem permissão implícita para modificar ou excluir. Ela sugere; o usuário
decide. *(`08`, `09`)*

## XVII — Inferência com Confiança
Toda inferência da IA (busca, relação, sugestão) expõe seu nível de confiança e, quando
possível, sua explicação. *(`09`, `15`, `24`, `37`)*

## XVIII — Fronteira de Autorização
Visualizar nunca implica poder modificar. Nenhuma ação real ocorre sem autorização
explícita. Componentes 3D e de UI nunca acessam filesystem ou banco diretamente — toda
operação cruza a fronteira única de comandos autorizados (Tauri). *(`02`, `08`, `09`,
`22`, `37`)*

## XIX — Operações Destrutivas
Toda operação destrutiva exige confirmação explícita e, quando possível, caminho de
recuperação. Conflitos nunca são sobrescritos silenciosamente. *(`07`, `08`, `27`, `28`)*

## XX — Menor Privilégio
O workspace define o limite autorizado de acesso. Integrações e agentes recebem apenas
o escopo estritamente necessário — nunca acesso global por padrão. *(`07`, `08`, `21`,
`22`)*

## XXI — Reuso Antes de Escala
A cidade cresce por componentes reutilizáveis (instancing, LOD), nunca por milhares de
modelos exclusivos. Em hardware insuficiente, o sistema degrada graciosamente em vez de
falhar. *(`05`, `18`, `19`, `31`)*

## XXII — Carregamento sob Demanda
Regiões, grafos e detalhes carregam sob demanda e por contexto — nunca o mundo inteiro
de uma vez. *(`05`, `25`)*

## XXIII — Linguagem Visual Única
Minimalista, industrial, brutalista, sci-fi e funcional — em todos os componentes, sem
exceção. *(`33`)*

## XXIV — Contra a Teia Ilegível
O mapa principal nunca vira teia de conexões. Um componente visual novo só nasce quando
o padrão existente não resolve. A cidade parece viva sem virar animação constante.
*(`15`, `16`, `25`, `33`)*

## XXV — Privacidade do Dado Sensível
Nenhum outro documento cita "Lei XXV" — é o único buraco real na sequência numérica.
Fechada por decisão do usuário (2026-08-20): é a lei de privacidade que `23` (memória e
contexto da IA) e `29` (observabilidade) precisam mas só conseguiam citar a Lei Suprema,
nunca uma lei numerada específica.

> A IA e o sistema de logs nunca armazenam ou registram senha, token, credencial,
> conteúdo de arquivo sensível ou dado pessoal sem finalidade concreta e declarada. O
> usuário pode visualizar, corrigir e apagar o que foi guardado sobre ele. Coleta serve
> ao usuário — nunca cria um perfil ou histórico que ele não pediu e não controla.

## XXVI — Histórico ≠ Backup
O histórico visual da cidade nunca substitui backup real dos arquivos. *(`26`, `30`)*

## XXVII — Evolução Real
Progressão e crescimento visual são consequência do trabalho real do usuário — nunca
pontos, moedas ou recompensas artificiais. *(`32`)*

## XXVIII — Alternativa Sempre Disponível
Todo modo de visualização (3D, 2D, lista, grafo) é completo e funcional por si só.
Ninguém fica preso ao 3D — o 2D e a lista servem tanto acessibilidade quanto preferência.
*(`04`, `10`, `31`)*
