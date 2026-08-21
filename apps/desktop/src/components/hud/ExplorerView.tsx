import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { City } from '../../domain/city';
import {
  type Classe,
  type Classificacao,
  CLASSE_ROTULO,
  classificar,
  MARCADORES_PROJETO,
  ORDEM_CLASSES,
} from '../../domain/classes';
import {
  createEntry,
  folderSize,
  type FolderEntry,
  movePath,
  openWithSystem,
  readPath,
  renamePath,
  revealInExplorer,
  type TamanhoPasta,
  trashPath,
} from '../../platform/fileOps';
import { isNative } from '../../platform/nativeDisk';
import { useSelection } from '../../state/selection';
import { IconFile, IconFolder, IconRefresh } from './icons';
import { ProjectPicker } from './ProjectPicker';
import { TerminalPanel } from './TerminalPanel';

interface Props {
  cities: City[];
  /** volumes indexados, para o modo "discos" */
  territories: Array<{ id: string; label: string; usage: number }>;
  /**
   * De onde a sessão começa.
   *
   * `projetos` abre pelos projetos indexados — o recorte que a cidade mostra.
   * `discos` abre pelos volumes, como o "Este Computador" do sistema: é o caminho para chegar
   * em pasta que NÃO virou cidade (a classificação corta em 80 cidades por volume).
   * Sem os dois, metade do disco ficava inalcançável pela interface.
   */
  modo: 'projetos' | 'discos';
  /**
   * O mundo veio do disco de verdade?
   *
   * Falso = mundo de exemplo. Os projetos existem na cena mas os caminhos deles não existem em
   * disco nenhum, então abrir um deles só produzia um 400 no console e uma lista vazia. Sem
   * este sinal a sessão convidava para uma navegação que não tinha para onde ir.
   */
  fromDisk: boolean;
  /** abrir já dentro desta pasta (vem da busca do topo); `null` = tela de escolha */
  caminhoInicial?: string | null;
  /** abrir com o terminal já aberto (vem da ficha da cidade) */
  terminalInicial?: boolean;
  onClose: () => void;
}

/** `relevancia` agrupa por classe; o resto é lista corrida, como no explorador do sistema. */
type Ordem = 'relevancia' | 'tipo' | 'nome' | 'tamanho' | 'data';

/** Quantas linhas entram na tela de uma vez. Uma pasta de 5 mil itens em DOM puro trava o
 *  scroll; e ninguém lê 5 mil linhas. O botão MOSTRAR MAIS deixa o corte explícito. */
const PAGINA = 300;

function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** Data relativa até uma semana, absoluta depois. "há 2 h" responde melhor que "21/08 01:14"
 *  para o que acabou de mudar, e pior para o que é de março — então usa os dois. */
function formatData(ms: number): string {
  if (!ms) return '—';
  const diff = Date.now() - ms;
  const min = Math.round(diff / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  if (d < 7) return `há ${d} d`;
  return new Date(ms).toLocaleDateString('pt-BR', {
    day: '2-digit', month: '2-digit', year: '2-digit',
  });
}

function extensaoDe(nome: string): string {
  const ponto = nome.lastIndexOf('.');
  return ponto > 0 ? nome.slice(ponto + 1).toUpperCase() : '';
}

/** Bytes que valem para ordenar: os do arquivo, ou os medidos da pasta quando existirem. */
function bytesDe(
  linha: { item: FolderEntry },
  tamanhos: Map<string, TamanhoPasta | 'medindo'>,
): number {
  if (linha.item.kind === 'file') return linha.item.size_bytes;
  const medida = tamanhos.get(linha.item.path);
  return medida && medida !== 'medindo' ? medida.bytes : 0;
}

/**
 * Célula de tamanho de uma PASTA.
 *
 * Antes era sempre um traço — e "o que está comendo meu disco" é a pergunta número um de
 * qualquer gerenciador de arquivos, a única que a interface não respondia.
 *
 * Três estados, e o terceiro é o que importa: quando o host esgota o orçamento de 1,5 s ou
 * esbarra em pasta sem permissão, o número volta **incompleto** e aparece com `+`. Exibir um
 * parcial como se fosse total seria pior que não medir (Lei I).
 */
function TamanhoDaPasta({
  medida, ligado, onMedir,
}: {
  medida: TamanhoPasta | 'medindo' | undefined;
  ligado: boolean;
  onMedir: () => void;
}) {
  if (medida === 'medindo') return <em className="explorer-medindo">somando…</em>;
  if (medida) {
    return (
      <span title={`${medida.files.toLocaleString('pt-BR')} arquivos${
        medida.completo ? '' : ' — soma incompleta (tempo ou permissão)'}`}
      >
        {formatBytes(medida.bytes)}{medida.completo ? '' : '+'}
      </span>
    );
  }
  if (ligado) return <em className="explorer-medindo">na fila</em>;
  // Medir uma pasta custa I/O de verdade; com o modo desligado, quem quiser um número pede.
  return (
    <button
      type="button"
      className="explorer-medir"
      title="Somar o conteúdo desta pasta"
      onClick={(e) => { e.stopPropagation(); onMedir(); }}
    >
      medir
    </button>
  );
}

/**
 * EXPLORADOR — a sessão inteira dedicada a navegar pastas.
 *
 * O painel lateral respondia "quais projetos existem"; não respondia "o que tem dentro". Para
 * isso o modelo mental já existe e é o do explorador do sistema: entra na pasta, sobe um nível,
 * volta, abre o arquivo. Copiar essa interação é Lei IV (familiaridade) — inventar uma
 * navegação nova aqui só faria o usuário reaprender o que já sabe.
 *
 * O que ele NÃO copia é o visual: continua sendo o mesmo vidro escuro com borda acesa do resto
 * do app, porque a cidade e a lista são duas leituras do mesmo mundo (Lei XXVIII), não dois
 * produtos.
 *
 * E o que ele acrescenta ao explorador do sistema é a CLASSE (ver `domain/classes.ts`): a lista
 * do Windows mostra 40 pastas com o mesmo ícone amarelo, onde 4 são suas e 36 são do sistema.
 * Aqui a classe vira cor, faixa e agrupamento — e o padrão de ordenação passa a ser
 * "relevância", que põe o seu trabalho no topo e o cache reconstruível no fim.
 *
 * ⚠️ Navega o DISCO, não o índice. A cidade mostra o que coube nos tetos de legibilidade
 * (400 prédios por cidade); aqui o usuário precisa ver tudo que está lá, inclusive o que a
 * cidade agregou. Por isso cada pasta é lida na hora pelo host.
 */
export function ExplorerView({
  cities, territories, modo, fromDisk, caminhoInicial, terminalInicial, onClose,
}: Props) {
  /** Há host para ler o disco. */
  const hospedado = isNative();
  /** Os caminhos que a cidade exibe existem de verdade (só depois de indexar o disco). */
  const nativo = hospedado && fromDisk;
  const { selectCity } = useSelection();

  /**
   * Pilha de caminhos visitados. É o que faz o "voltar" existir de verdade.
   *
   * Quando a sessão nasce apontada para uma pasta (busca do topo), essa pasta JÁ é o primeiro
   * item do histórico — em vez de um estado inicial vazio corrigido por um efeito, que daria
   * um quadro com a tela de escolha piscando antes da pasta aparecer.
   */
  const [historico, setHistorico] = useState<string[]>(
    () => (caminhoInicial ? [caminhoInicial] : []),
  );
  const [indice, setIndice] = useState(caminhoInicial ? 0 : -1);
  const caminho = indice >= 0 ? historico[indice] : null;

  const [itens, setItens] = useState<FolderEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [cortado, setCortado] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  /**
   * Seleção MÚLTIPLA. `selecionados` é a lista; `ancora` é o último clicado sem modificador
   * e serve de ponto de partida para o Shift — exatamente como no explorador do sistema.
   */
  const [selecionados, setSelecionados] = useState<string[]>([]);
  const [ancora, setAncora] = useState<string | null>(null);
  /** tamanhos recursivos já medidos; `'medindo'` enquanto o host soma */
  const [tamanhos, setTamanhos] = useState<Map<string, TamanhoPasta | 'medindo'>>(
    () => new Map(),
  );
  const [medirPastas, setMedirPastas] = useState(false);
  /** itens sendo arrastados e a pasta sob o cursor */
  const [arrastando, setArrastando] = useState<string[]>([]);
  const [alvoSolta, setAlvoSolta] = useState<string | null>(null);
  const [filtro, setFiltro] = useState('');
  const [ordem, setOrdem] = useState<Ordem>('relevancia');
  const [soClasse, setSoClasse] = useState<Classe | null>(null);
  const [mostrarOcultos, setMostrarOcultos] = useState(false);
  const [limite, setLimite] = useState(PAGINA);
  const [renomeando, setRenomeando] = useState<{ path: string; valor: string } | null>(null);
  const [criando, setCriando] = useState<{ valor: string; tipo: 'file' | 'folder' } | null>(null);
  /** Alvo aguardando confirmação de lixeira. Só existe para item protegido (Lei XIX). */
  const [confirmando, setConfirmando] = useState<string | null>(null);
  /** Caminho sendo digitado à mão (Ctrl+L). `null` = migalhas visíveis. */
  const [digitandoCaminho, setDigitandoCaminho] = useState<string | null>(null);
  const [terminalAberto, setTerminalAberto] = useState(Boolean(terminalInicial));
  const [aviso, setAviso] = useState<string | null>(null);

  const pedido = useRef<string | null>(null);
  /** Pasta a que os tamanhos medidos pertencem. */
  const pastaMedida = useRef<string | null>(null);

  const carregar = useCallback(async (alvo: string) => {
    pedido.current = alvo;
    setCarregando(true);
    setErro(null);
    setSelecionados([]);
    setAncora(null);
    setConfirmando(null);
    // Trocar de pasta reinicia paginação e chip de classe. Aqui, e não num efeito sobre
    // `caminho`: este é o único ponto por onde toda troca de pasta passa — clique, migalha,
    // voltar, avançar, recarregar — e um efeito extra só somaria um render.
    setLimite(PAGINA);
    setSoClasse(null);
    try {
      const r = await readPath(alvo);
      // Descarta resposta de um caminho que não é mais o atual: navegar rápido entre pastas
      // faria a resposta lenta da anterior sobrescrever a lista da seguinte.
      if (pedido.current !== alvo) return;
      if (r.kind === 'folder' && r.readable) {
        setItens(r.entries);
        /**
         * Tamanhos só se perdem quando a PASTA muda — não a cada releitura dela.
         *
         * Limpar em todo `carregar` parecia certo e estava errado: o vigia relê a pasta a
         * cada mudança no disco, então um número que custou segundos de varredura sumia
         * porque alguém salvou um arquivo ali. Na tela, o tamanho piscava de volta para
         * "medir" sozinho. Pego pela bancada, que mediu, foi mexer no disco e leu de novo.
         */
        setTamanhos((atuais) => (pastaMedida.current === alvo ? atuais : new Map()));
        pastaMedida.current = alvo;
        setTotal(r.total ?? r.entries.length);
        setCortado(Boolean(r.truncated));
      } else if (r.kind === 'folder') {
        setItens([]);
        setTotal(0);
        setErro(r.reason);
      } else {
        setItens([]);
        setTotal(0);
        setErro('esse caminho é um arquivo, não uma pasta');
      }
    } catch (e) {
      if (pedido.current !== alvo) return;
      setItens([]);
      setTotal(0);
      setErro(e instanceof Error ? e.message : 'falha ao ler a pasta');
    } finally {
      if (pedido.current === alvo) setCarregando(false);
    }
  }, []);

  useEffect(() => {
    if (caminho) void carregar(caminho);
  }, [caminho, carregar]);

  /**
   * O vigia do disco fala; a pasta aberta escuta.
   *
   * É aqui que o watcher deixa de ser um contador no topo e vira algo útil: se alguém salvar
   * um arquivo nesta pasta por fora do app — um editor, um `git pull`, um download — a lista
   * se atualiza sozinha, como a janela do explorador do sistema faz.
   *
   * Recarrega só quando a mudança é DESTA pasta. Recarregar a cada evento do disco inteiro
   * transformaria um `npm install` em qualquer canto numa enxurrada de releituras aqui.
   */
  useEffect(() => {
    if (!caminho) return;
    const aqui = caminho.toLowerCase().replace(/\/$/, '');

    function aoMudar(evento: Event) {
      const lote = (evento as CustomEvent).detail as {
        volume?: string; changes?: Array<{ path: string }>;
      };
      const volume = (lote.volume ?? '').replace(/\/$/, '').toLowerCase();
      const tocou = (lote.changes ?? []).some(({ path }) => {
        if (path === '*') return true;
        const completo = `${volume}/${path}`.toLowerCase();
        const pasta = completo.slice(0, completo.lastIndexOf('/'));
        return pasta === aqui;
      });
      if (tocou) void carregar(caminho!);
    }

    window.addEventListener('filecity:mudou', aoMudar);
    return () => window.removeEventListener('filecity:mudou', aoMudar);
  }, [caminho, carregar]);

  const navegar = useCallback((alvo: string) => {
    setHistorico((h) => {
      // Navegar depois de ter voltado descarta o "à frente" — é o comportamento de qualquer
      // navegador ou explorador, e o que evita um histórico em árvore que ninguém entende.
      setIndice((i) => i + 1);
      return [...h.slice(0, indice + 1), alvo];
    });
  }, [indice]);

  const voltar = useCallback(() => setIndice((i) => Math.max(0, i - 1)), []);
  const avancar = useCallback(
    () => setIndice((i) => Math.min(historico.length - 1, i + 1)),
    [historico.length],
  );

  const subir = useCallback(() => {
    if (!caminho) return;
    const corte = caminho.lastIndexOf('/');
    if (corte < 0) return;
    // Um nível abaixo da raiz sobe para a RAIZ DO VOLUME, com a barra ("B:/"). Antes esta
    // condição simplesmente não fazia nada, e o botão "acima" morria a um passo do topo.
    if (corte <= 2) {
      const raiz = `${caminho.slice(0, corte)}/`;
      if (raiz !== caminho) navegar(raiz);
      return;
    }
    navegar(caminho.slice(0, corte));
  }, [caminho, navegar]);

  async function acao(fn: () => Promise<void>, mensagem: string) {
    setErro(null);
    try {
      await fn();
      setAviso(mensagem);
      if (caminho) await carregar(caminho);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'falha');
    }
  }

  /**
   * Aplica uma ação a TODOS os selecionados, em série.
   *
   * Em série e não em paralelo de propósito: dez exclusões simultâneas disputam a mesma API do
   * Windows e o erro que volta é genérico. Uma de cada vez custa milissegundos a mais e diz
   * exatamente qual falhou — que é a informação que importa quando uma falha.
   */
  async function acaoEmLote(
    fn: (caminhoDoItem: string) => Promise<void>,
    verbo: string,
  ) {
    const alvos = [...selecionados];
    if (alvos.length === 0) return;
    setErro(null);
    const falhas: string[] = [];

    for (const alvo of alvos) {
      try {
        await fn(alvo);
      } catch (e) {
        falhas.push(`${alvo.slice(alvo.lastIndexOf('/') + 1)}: ${
          e instanceof Error ? e.message : 'falha'}`);
      }
    }

    if (falhas.length) setErro(`${falhas.length} de ${alvos.length} falharam — ${falhas[0]}`);
    else setAviso(`${alvos.length} ${alvos.length === 1 ? 'item' : 'itens'} ${verbo}`);
    if (caminho) await carregar(caminho);
  }

  /**
   * Clique com os modificadores do explorador do sistema.
   *
   * Sem modificador troca a seleção; `Ctrl` alterna um item; `Shift` estende da âncora até
   * aqui. A âncora só se move no clique simples — é o que faz duas faixas seguidas com Shift
   * se comportarem como as pessoas esperam.
   */
  const clicarItem = useCallback((
    alvo: string,
    e: { ctrlKey: boolean; shiftKey: boolean },
    // A ordem exibida vem de fora em vez de morar numa ref sincronizada por efeito: quem
    // chama já a tem em mãos, e uma ref a mais seria estado paralelo para manter em dia.
    ordemNaTela: string[],
  ) => {
    setConfirmando(null);
    if (e.shiftKey && ancora) {
      const de = ordemNaTela.indexOf(ancora);
      const ate = ordemNaTela.indexOf(alvo);
      if (de >= 0 && ate >= 0) {
        const [i, j] = de <= ate ? [de, ate] : [ate, de];
        setSelecionados(ordemNaTela.slice(i, j + 1));
        return;
      }
    }
    if (e.ctrlKey) {
      setSelecionados((atuais) =>
        atuais.includes(alvo) ? atuais.filter((c) => c !== alvo) : [...atuais, alvo],
      );
      setAncora(alvo);
      return;
    }
    setSelecionados([alvo]);
    setAncora(alvo);
  }, [ancora]);

  /** Pede ao host o tamanho recursivo de uma pasta, uma por vez. */
  const medirPasta = useCallback(async (alvo: string) => {
    setTamanhos((mapa) => {
      if (mapa.has(alvo)) return mapa;
      const proximo = new Map(mapa);
      proximo.set(alvo, 'medindo');
      return proximo;
    });
    try {
      const r = await folderSize(alvo);
      setTamanhos((mapa) => new Map(mapa).set(alvo, r));
    } catch {
      // Pasta sem permissão é o caso normal no Windows. Marca como zero-incompleto em vez de
      // ficar girando para sempre.
      setTamanhos((mapa) =>
        new Map(mapa).set(alvo, { path: alvo, bytes: 0, files: 0, completo: false }));
    }
  }, []);

  // ESC fecha o explorador ANTES de chegar na câmera. Sem a fase de captura + stopPropagation,
  // o mesmo ESC recuaria a câmera por baixo do painel aberto.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const alvo = e.target as HTMLElement | null;
      const digitando = alvo && /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName);

      // Ctrl+L abre a barra de endereço, como em qualquer explorador ou navegador. É o único
      // jeito de chegar numa pasta que não está a um clique de distância — e, sem ele, um
      // caminho que o usuário já tem copiado precisava ser percorrido pasta por pasta.
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l' && caminho) {
        e.preventDefault();
        e.stopPropagation();
        setDigitandoCaminho(caminho);
        return;
      }

      // Ctrl+` abre e fecha o terminal — a convenção do VS Code, que é onde essa tecla já
      // está no dedo de quem vai usar isto.
      if ((e.ctrlKey || e.metaKey) && (e.key === '`' || e.code === 'Backquote') && caminho) {
        e.preventDefault();
        e.stopPropagation();
        setTerminalAberto((v) => !v);
        return;
      }

      if (e.key === 'Escape') {
        e.stopPropagation();
        // ESC dentro de um campo esvazia o campo e devolve o foco — como no explorador do
        // sistema. Fechar a sessão inteira porque alguém quis limpar a busca seria punir um
        // gesto comum; o segundo ESC (já fora do campo) é que fecha.
        if (digitandoCaminho !== null) {
          setDigitandoCaminho(null);
          alvo?.blur();
          return;
        }
        if (digitando) {
          (alvo as HTMLInputElement).value = '';
          setFiltro('');
          setRenomeando(null);
          setCriando(null);
          alvo?.blur();
          return;
        }
        if (renomeando || criando || confirmando) {
          setRenomeando(null);
          setCriando(null);
          setConfirmando(null);
          return;
        }
        onClose();
        return;
      }
      if (digitando) return;
      // Alt+← / Alt+→ e Backspace: os atalhos que o explorador do sistema já usa.
      if (e.key === 'Backspace') {
        e.stopPropagation();
        subir();
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.stopPropagation();
        voltar();
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.stopPropagation();
        avancar();
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, subir, voltar, avancar, renomeando, criando, confirmando, caminho, digitandoCaminho]);

  /**
   * Classifica cada item da pasta.
   *
   * O sinal dos irmãos entra só como DESEMPATE, e não como regra geral. Se um `package.json`
   * na pasta pintasse tudo de "trabalho", a lista inteira viraria uma cor só e o agrupamento
   * perderia a razão de existir. Como desempate ele resolve o caso que interessa: a subpasta
   * `assets` de um projeto é trabalho, e não "comum".
   */
  const classificados = useMemo(() => {
    const ehProjeto = itens.some((i) => MARCADORES_PROJETO.has(i.name.toLowerCase()));
    return itens.map((item) => {
      const cls = classificar(item.path, item.kind);
      if (cls.classe === 'comum' && ehProjeto) {
        return {
          item,
          cls: { ...cls, classe: 'trabalho' as Classe, nivel: 5,
                 motivo: 'está dentro de uma pasta de projeto' },
        };
      }
      return { item, cls };
    });
  }, [itens]);

  /** Contagem por classe — alimenta os chips de filtro e responde "o que tem aqui" antes de
   *  qualquer leitura de nome. */
  const porClasse = useMemo(() => {
    const mapa = new Map<Classe, number>();
    for (const { item, cls } of classificados) {
      if (!mostrarOcultos && item.oculto) continue;
      mapa.set(cls.classe, (mapa.get(cls.classe) ?? 0) + 1);
    }
    return mapa;
  }, [classificados, mostrarOcultos]);

  const visiveis = useMemo(() => {
    const termo = filtro.trim().toLowerCase();
    const lista = classificados.filter(({ item, cls }) => {
      if (!mostrarOcultos && item.oculto) return false;
      if (soClasse && cls.classe !== soClasse) return false;
      return !termo || item.name.toLowerCase().includes(termo);
    });

    return [...lista].sort((a, b) => {
      switch (ordem) {
        case 'relevancia':
          // Classe primeiro, pasta antes de arquivo, e mais recente antes dentro do empate:
          // é a ordem que responde "o que importa aqui e o que mudou".
          return (
            b.cls.nivel - a.cls.nivel ||
            (a.item.kind === b.item.kind ? 0 : a.item.kind === 'folder' ? -1 : 1) ||
            b.item.modified_ms - a.item.modified_ms
          );
        case 'tipo':
          return a.item.kind === b.item.kind
            ? a.item.name.localeCompare(b.item.name, 'pt-BR')
            : a.item.kind === 'folder' ? -1 : 1;
        case 'tamanho':
          // Pasta usa o tamanho MEDIDO quando existe. Sem isso, ordenar por tamanho jogava
          // toda pasta para o fim com zero — justamente onde costuma estar o espaço ocupado.
          return bytesDe(b, tamanhos) - bytesDe(a, tamanhos);
        case 'data':
          return b.item.modified_ms - a.item.modified_ms;
        default:
          return a.item.name.localeCompare(b.item.name, 'pt-BR');
      }
    });
  }, [classificados, filtro, ordem, soClasse, mostrarOcultos, tamanhos]);

  /** Só agrupa quando a ordem é por relevância E a lista não está recortada: com filtro ativo
   *  os cabeçalhos de classe passariam a mentir sobre a contagem que exibem. */
  const agrupado = ordem === 'relevancia' && !soClasse && !filtro.trim();

  /**
   * A fatia que vai pra tela, já com a marca de onde abre um grupo.
   *
   * Calculado aqui, e não no JSX: marcar o cabeçalho exige lembrar da classe da linha anterior,
   * e uma variável mutável atravessando o `map` do render é justamente o padrão que quebra
   * quando o React re-renderiza no meio (StrictMode faz isso de propósito).
   */
  const naTela = useMemo(() => {
    const corte = visiveis.slice(0, limite);
    const saida: Array<{ item: FolderEntry; cls: Classificacao; abre: boolean }> = [];
    let anterior: Classe | null = null;
    for (const linha of corte) {
      const abre = agrupado && linha.cls.classe !== anterior;
      if (abre) anterior = linha.cls.classe;
      saida.push({ ...linha, abre });
    }
    return saida;
  }, [visiveis, limite, agrupado]);

  /**
   * Mede as pastas visíveis quando o modo está ligado — **uma de cada vez**.
   *
   * Disparar todas juntas viraria uma tempestade de varreduras concorrentes no mesmo disco:
   * cada uma fica mais lenta e o total demora mais que em fila. E ligado por botão, não por
   * padrão, porque medir uma pasta grande custa I/O de verdade — cobrar isso de quem só quer
   * ver uma lista seria caro sem ser pedido.
   */
  useEffect(() => {
    if (!medirPastas || !hospedado) return;
    const pendente = naTela.find(
      ({ item }) => item.kind === 'folder' && !tamanhos.has(item.path),
    );
    if (!pendente) return;
    let vivo = true;
    void (async () => {
      await medirPasta(pendente.item.path);
      if (!vivo) return;
    })();
    return () => { vivo = false; };
  }, [medirPastas, hospedado, naTela, tamanhos, medirPasta]);

  const ocultosNaPasta = classificados.filter(({ item }) => item.oculto).length;

  const migalhas = useMemo(() => {
    if (!caminho) return [];
    const partes = caminho.split('/').filter(Boolean);
    return partes.map((nome, i) => ({
      nome,
      // A raiz do volume precisa da barra: `B:` sozinho NÃO é caminho absoluto no Windows (é
      // relativo ao diretório atual daquele drive), e o host recusa com 400. A migalha do
      // volume era a única que não navegava, e o erro só aparecia no console.
      alvo: i === 0 ? `${nome}/` : partes.slice(0, i + 1).join('/'),
    }));
  }, [caminho]);

  // ── Nada aberto ainda: a escolha do ponto de partida ──────────────────────
  //
  // Delegado ao `ProjectPicker`: a tela de partida cresceu de uma grade simples para
  // fixados + recentes + agrupamento + ordenação, e mantê-la aqui dentro dobraria o tamanho
  // deste arquivo por uma responsabilidade que é outra (escolher por onde entrar, não
  // navegar o que já está aberto).
  if (!caminho) {
    const discos = modo === 'discos';
    return (
      <section className="explorer">
        <header className="explorer-head">
          <h2>{discos ? 'ARQUIVOS' : 'PROJETOS'}</h2>
          <span className="explorer-sub">
            {discos
              ? `${territories.length} volumes · abra um para percorrer o disco`
              : `${cities.length} indexados · escolha um para abrir`}
          </span>
          <button type="button" className="explorer-close" onClick={onClose} title="Fechar (ESC)">
            ✕
          </button>
        </header>

        <ProjectPicker
          cities={cities}
          territories={territories}
          modo={modo}
          hospedado={hospedado}
          navegavel={nativo}
          onAbrir={(alvo, cityId) => {
            // Abrir um projeto também leva a câmera até a cidade dele: as duas leituras do
            // mesmo mundo ficam sincronizadas em vez de viverem separadas (Lei XXVIII).
            if (cityId) selectCity(cityId);
            if (hospedado) navegar(alvo);
          }}
        />
      </section>
    );
  }

  // ── Dentro de uma pasta ───────────────────────────────────────────────────
  return (
    <section className="explorer">
      <header className="explorer-head">
        <div className="explorer-nav">
          <button type="button" onClick={voltar} disabled={indice <= 0} title="Voltar (Alt+←)">
            ‹
          </button>
          <button
            type="button"
            onClick={avancar}
            disabled={indice >= historico.length - 1}
            title="Avançar (Alt+→)"
          >
            ›
          </button>
          <button type="button" onClick={subir} title="Acima (Backspace)">
            ↑
          </button>
          <button
            type="button"
            onClick={() => caminho && void carregar(caminho)}
            title="Recarregar"
          >
            <IconRefresh />
          </button>
        </div>

        {digitandoCaminho !== null ? (
          <form
            className="explorer-endereco"
            onSubmit={(e) => {
              e.preventDefault();
              const alvo = digitandoCaminho.trim().replace(/\\/g, '/');
              setDigitandoCaminho(null);
              // Uma raiz de volume digitada sem barra (`C:`) é caminho RELATIVO no Windows e
              // o host recusa. Completar aqui evita transformar um acerto do usuário em erro.
              if (alvo) navegar(/^[A-Za-z]:$/.test(alvo) ? `${alvo}/` : alvo);
            }}
          >
            <input
              autoFocus
              value={digitandoCaminho}
              spellCheck={false}
              aria-label="Caminho"
              onChange={(e) => setDigitandoCaminho(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={() => setDigitandoCaminho(null)}
            />
          </form>
        ) : (
          <nav
            className="explorer-migalhas"
            aria-label="Caminho"
            title="Ctrl+L para digitar o caminho"
            // Clicar no vazio da barra abre a edição — o mesmo gesto do explorador do sistema.
            // Só no vazio: um clique que caísse num segmento continua sendo navegação.
            onClick={(e) => {
              if (e.target === e.currentTarget) setDigitandoCaminho(caminho ?? '');
            }}
          >
            {migalhas.map((m, i) => (
              <button
                key={m.alvo}
                type="button"
                onClick={() => navegar(m.alvo)}
                // O último segmento é onde já estamos: clicável seria um recarregamento
                // disfarçado de navegação.
                disabled={i === migalhas.length - 1}
                data-alvo={alvoSolta === m.alvo ? true : undefined}
                // A migalha também recebe o que se arrasta: é como se move um arquivo para
                // CIMA na árvore. Sem isso, subir um nível exigiria navegar, voltar e refazer
                // a seleção — três passos para o gesto mais comum de organizar.
                onDragOver={(e) => {
                  if (arrastando.length === 0 || i === migalhas.length - 1) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (alvoSolta !== m.alvo) setAlvoSolta(m.alvo);
                }}
                onDragLeave={() => setAlvoSolta((a) => (a === m.alvo ? null : a))}
                onDrop={(e) => {
                  e.preventDefault();
                  const carga = arrastando;
                  setAlvoSolta(null);
                  setArrastando([]);
                  if (carga.length === 0) return;
                  void (async () => {
                    setErro(null);
                    const falhas: string[] = [];
                    for (const origem of carga) {
                      try {
                        await movePath(origem, m.alvo);
                      } catch (erroMover) {
                        falhas.push(erroMover instanceof Error ? erroMover.message : 'falha');
                      }
                    }
                    if (falhas.length) setErro(falhas[0]);
                    else setAviso(`movido para ${m.nome}`);
                    if (caminho) await carregar(caminho);
                  })();
                }}
              >
                {m.nome}
              </button>
            ))}
          </nav>
        )}

        <button type="button" className="explorer-close" onClick={onClose} title="Fechar (ESC)">
          ✕
        </button>
      </header>

      <div className="explorer-barra">
        <input
          className="explorer-busca"
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          placeholder="filtrar nesta pasta…"
          aria-label="Filtrar"
        />
        <select
          value={ordem}
          onChange={(e) => setOrdem(e.target.value as Ordem)}
          aria-label="Ordenar por"
        >
          <option value="relevancia">relevância</option>
          <option value="tipo">pastas primeiro</option>
          <option value="nome">nome</option>
          <option value="tamanho">tamanho</option>
          <option value="data">modificado</option>
        </select>
        <button type="button" onClick={() => setCriando({ valor: '', tipo: 'folder' })}>
          NOVO
        </button>
        <button
          type="button"
          data-ativo={terminalAberto}
          onClick={() => setTerminalAberto((v) => !v)}
          title="Terminal nesta pasta (Ctrl+`)"
        >
          {'>_'} TERMINAL
        </button>
        {hospedado && (
          <button
            type="button"
            data-ativo={medirPastas}
            onClick={() => setMedirPastas((v) => !v)}
            title="Somar o conteúdo das pastas visíveis"
          >
            TAMANHOS
          </button>
        )}
        {ocultosNaPasta > 0 && (
          <button
            type="button"
            data-ativo={mostrarOcultos}
            onClick={() => setMostrarOcultos((v) => !v)}
            title={`${ocultosNaPasta} itens ocultos ou de sistema`}
          >
            {mostrarOcultos ? 'ESCONDER' : `OCULTOS (${ocultosNaPasta})`}
          </button>
        )}
        <span className="explorer-contagem">
          {visiveis.length} de {total || itens.length}
        </span>
      </div>

      {/* Chips de classe: o "onde está meu espaço" em um clique. Uma pasta com 4 mil itens
          responde "3 800 são descartáveis" antes de o usuário ler um nome sequer. */}
      {porClasse.size > 1 && (
        <div className="explorer-classes" role="group" aria-label="Filtrar por classe">
          <button
            type="button"
            data-ativo={soClasse === null}
            onClick={() => setSoClasse(null)}
          >
            TUDO
          </button>
          {ORDEM_CLASSES.filter((c) => porClasse.has(c)).map((c) => (
            <button
              key={c}
              type="button"
              data-classe={c}
              data-ativo={soClasse === c}
              onClick={() => setSoClasse(soClasse === c ? null : c)}
            >
              {CLASSE_ROTULO[c]} <b>{porClasse.get(c)}</b>
            </button>
          ))}
        </div>
      )}

      {criando && (
        <form
          className="explorer-linha-acao"
          onSubmit={(e) => {
            e.preventDefault();
            const nome = criando.valor.trim();
            const tipo = criando.tipo;
            setCriando(null);
            if (!nome || !caminho) return;
            void acao(async () => {
              await createEntry(caminho, nome, tipo);
            }, tipo === 'folder' ? 'pasta criada' : 'arquivo criado');
          }}
        >
          <select
            value={criando.tipo}
            onChange={(e) =>
              setCriando({ valor: criando.valor, tipo: e.target.value as 'file' | 'folder' })
            }
          >
            <option value="folder">pasta</option>
            <option value="file">arquivo</option>
          </select>
          <input
            autoFocus
            value={criando.valor}
            placeholder="nome"
            onChange={(e) => setCriando({ valor: e.target.value, tipo: criando.tipo })}
          />
          <button type="submit">CRIAR</button>
          <button type="button" onClick={() => setCriando(null)}>✕</button>
        </form>
      )}

      {carregando && <p className="explorer-nota">lendo…</p>}
      {erro && <p className="explorer-erro">{erro}</p>}
      {aviso && !erro && <p className="explorer-ok">{aviso}</p>}
      {cortado && (
        <p className="explorer-nota">
          pasta com {total.toLocaleString('pt-BR')} itens — o host entregou os primeiros{' '}
          {itens.length.toLocaleString('pt-BR')}. Use o filtro para chegar no que procura.
        </p>
      )}

      <div className="explorer-lista" role="listbox" aria-label="Conteúdo da pasta">
        <div className="explorer-cabecalho">
          <span />
          <span>NOME</span>
          <span>CLASSE</span>
          <span>MODIFICADO</span>
          <span>TAMANHO</span>
        </div>

        {!carregando && visiveis.length === 0 && !erro && (
          <p className="explorer-nota">
            {itens.length === 0 ? 'pasta vazia' : 'nada corresponde ao filtro'}
          </p>
        )}

        {naTela.map(({ item, cls, abre }) => {
          const emEdicao = renomeando?.path === item.path;

          return (
            <div key={item.path} className="explorer-bloco">
              {abre && (
                <h4 className="explorer-grupo" data-classe={cls.classe}>
                  {CLASSE_ROTULO[cls.classe]}
                  <span>{porClasse.get(cls.classe)}</span>
                </h4>
              )}

              <div
                className="explorer-item"
                data-selecionado={selecionados.includes(item.path)}
                data-tipo={item.kind}
                data-classe={cls.classe}
                data-oculto={item.oculto ? true : undefined}
                data-alvo={alvoSolta === item.path ? true : undefined}
                role="option"
                aria-selected={selecionados.includes(item.path)}
                tabIndex={0}
                title={cls.motivo}
                // Arrastar é o gesto de mover. Só faz sentido com host: no navegador não há
                // caminho absoluto para entregar do outro lado.
                draggable={hospedado && !emEdicao}
                onDragStart={(e) => {
                  // Arrastar um item fora da seleção passa a arrastar só ele — como no
                  // explorador do sistema. Arrastar um selecionado leva a seleção inteira.
                  const carga = selecionados.includes(item.path) ? selecionados : [item.path];
                  setArrastando(carga);
                  if (!selecionados.includes(item.path)) {
                    setSelecionados([item.path]);
                    setAncora(item.path);
                  }
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', carga.join('\n'));
                }}
                onDragEnd={() => { setArrastando([]); setAlvoSolta(null); }}
                onDragOver={(e) => {
                  // Só pasta recebe, e nunca a própria origem: soltar um item nele mesmo é
                  // um gesto sem significado que só produziria um erro do sistema.
                  if (item.kind !== 'folder' || arrastando.length === 0) return;
                  if (arrastando.includes(item.path)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (alvoSolta !== item.path) setAlvoSolta(item.path);
                }}
                onDragLeave={() => setAlvoSolta((a) => (a === item.path ? null : a))}
                onDrop={(e) => {
                  e.preventDefault();
                  const carga = arrastando;
                  setAlvoSolta(null);
                  setArrastando([]);
                  if (item.kind !== 'folder' || carga.length === 0) return;
                  void (async () => {
                    setErro(null);
                    const falhas: string[] = [];
                    for (const origem of carga) {
                      try {
                        await movePath(origem, item.path);
                      } catch (erroMover) {
                        falhas.push(erroMover instanceof Error ? erroMover.message : 'falha');
                      }
                    }
                    if (falhas.length) setErro(falhas[0]);
                    else setAviso(`movido para ${item.name}`);
                    if (caminho) await carregar(caminho);
                  })();
                }}
                onClick={(e) => clicarItem(item.path, e, naTela.map((l) => l.item.path))}
                onDoubleClick={() => {
                  if (item.kind === 'folder') navegar(item.path);
                  else void acao(() => openWithSystem(item.path), 'aberto no programa padrão');
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  if (item.kind === 'folder') navegar(item.path);
                  else void acao(() => openWithSystem(item.path), 'aberto no programa padrão');
                }}
              >
                <span className="explorer-icone">
                  {item.kind === 'folder' ? <IconFolder /> : <IconFile />}
                </span>

                {emEdicao ? (
                  <form
                    className="explorer-renome"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const nome = renomeando.valor.trim();
                      setRenomeando(null);
                      if (!nome || nome === item.name) return;
                      void acao(async () => {
                        await renamePath(item.path, nome);
                      }, 'renomeado');
                    }}
                  >
                    <input
                      autoFocus
                      value={renomeando.valor}
                      onChange={(e) => setRenomeando({ path: item.path, valor: e.target.value })}
                      onBlur={() => setRenomeando(null)}
                    />
                  </form>
                ) : (
                  <span className="explorer-nome">
                    {item.name}
                    {cls.protegido && <i className="explorer-selo" title="protegido">🔒</i>}
                    {item.atalho && <i className="explorer-selo" title="atalho / link">↪</i>}
                    {item.somente_leitura && (
                      <i className="explorer-selo" title="somente leitura">◔</i>
                    )}
                  </span>
                )}

                <span className="explorer-tipo" data-classe={cls.classe}>
                  {item.kind === 'folder' ? 'Pasta' : extensaoDe(item.name) || 'Arquivo'}
                </span>
                <span className="explorer-data">{formatData(item.modified_ms)}</span>
                <span className="explorer-tamanho">
                  {item.kind === 'file'
                    ? formatBytes(item.size_bytes)
                    : <TamanhoDaPasta
                        medida={tamanhos.get(item.path)}
                        ligado={medirPastas}
                        onMedir={() => void medirPasta(item.path)}
                      />}
                </span>

                {/* Ações aparecem no item ÂNCORA — barra fixa desperdiçaria espaço permanente
                    para algo que só vale com alvo escolhido. Com vários selecionados, elas
                    valem para todos e o rótulo diz quantos. */}
                {ancora === item.path && !emEdicao && (
                  <span className="explorer-acoes">
                    {selecionados.length > 1 && (
                      <span className="explorer-lote">{selecionados.length} selecionados</span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void acao(() => revealInExplorer(item.path), 'revelado');
                      }}
                    >
                      NA PASTA
                    </button>
                    {/* Renomear é o único que não vale em lote: dois arquivos não podem
                        receber o mesmo nome, e pedir um nome por item viraria um formulário. */}
                    <button
                      type="button"
                      disabled={selecionados.length > 1}
                      title={selecionados.length > 1 ? 'renomeie um de cada vez' : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenomeando({ path: item.path, valor: item.name });
                      }}
                    >
                      RENOMEAR
                    </button>

                    {/* Lei XIX: destrutivo em item protegido pede confirmação. Em item comum,
                        não — a lixeira já É a rede de segurança, e confirmar tudo treina o
                        usuário a clicar SIM sem ler, que é o oposto do objetivo. */}
                    {confirmando === item.path ? (
                      <>
                        <span className="explorer-confirma">
                          {selecionados.length > 1
                            ? `${selecionados.length} itens, com protegidos entre eles.`
                            : cls.classe === 'sistema'
                              ? 'do sistema — pode quebrar o Windows.'
                              : 'de um programa instalado.'}{' '}
                          Mandar para a lixeira?
                        </span>
                        <button
                          type="button"
                          className="explorer-perigo"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmando(null);
                            void acaoEmLote((alvo) => trashPath(alvo), 'na lixeira');
                          }}
                        >
                          SIM
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmando(null);
                          }}
                        >
                          NÃO
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="explorer-perigo"
                        onClick={(e) => {
                          e.stopPropagation();
                          // Em lote, basta UM protegido para pedir confirmação: a alternativa
                          // seria apagar nove livres e parar no décimo, com metade feita.
                          const algumProtegido = selecionados.some((alvo) =>
                            classificar(alvo, 'file').protegido,
                          ) || cls.protegido;
                          if (algumProtegido) setConfirmando(item.path);
                          else void acaoEmLote((alvo) => trashPath(alvo), 'na lixeira');
                        }}
                      >
                        LIXEIRA{selecionados.length > 1 ? ` (${selecionados.length})` : ''}
                      </button>
                    )}
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {visiveis.length > naTela.length && (
          <button
            type="button"
            className="explorer-mais"
            onClick={() => setLimite((l) => l + PAGINA)}
          >
            MOSTRAR MAIS — {(visiveis.length - naTela.length).toLocaleString('pt-BR')} restantes
          </button>
        )}
      </div>

      {terminalAberto && (
        <TerminalPanel
          cwd={caminho}
          onNavegar={navegar}
          // Um comando pode ter criado, movido ou apagado arquivo. Sem reler, a lista
          // continuaria mostrando o disco de antes do comando — e a interface passaria a
          // discordar do disco, que é o pecado da Lei I.
          onMudou={() => void carregar(caminho)}
          onClose={() => setTerminalAberto(false)}
        />
      )}
    </section>
  );
}
