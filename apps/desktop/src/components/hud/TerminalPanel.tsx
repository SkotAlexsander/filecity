import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listShells, type ShellDisponivel } from '../../platform/fileOps';
import { killCommand, runCommand, type Shell } from '../../platform/terminal';

interface Props {
  /** pasta de trabalho — sempre a que o explorador está mostrando */
  cwd: string;
  /** `cd` não sobrevive a um processo por comando; então `cd` navega o app (ver abaixo) */
  onNavegar: (caminho: string) => void;
  /** comando terminou: a pasta pode ter mudado no disco */
  onMudou: () => void;
  onClose: () => void;
}

type Linha = { tipo: 'comando' | 'saida' | 'nota' | 'erro'; texto: string };

const CHAVE_HISTORICO = 'filecity:terminal:historico';
const MAX_HISTORICO = 100;
/** Teto de linhas mantidas no DOM. Acima disso o painel engasga ao rolar. */
const MAX_LINHAS = 4000;

/** Programas que exigem um terminal de verdade e aqui só travariam ou sairiam vazios. */
const INTERATIVOS = /^(vim|vi|nano|emacs|less|more|top|htop|ssh|ftp|telnet|python|python3|node|irb|psql|mysql|sqlite3)(\s|$)/i;

function carregarHistorico(): string[] {
  try {
    const cru = localStorage.getItem(CHAVE_HISTORICO);
    const lista = cru ? JSON.parse(cru) : [];
    return Array.isArray(lista) ? lista.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Encurta o caminho no prompt pelo MEIO: o fim é o que identifica a pasta. */
function promptDe(caminho: string): string {
  if (caminho.length <= 46) return caminho;
  const partes = caminho.split('/');
  return partes.length > 3
    ? `${partes[0]}/…/${partes.slice(-2).join('/')}`
    : `…${caminho.slice(-44)}`;
}

/**
 * Caminho absoluto do Windows dentro de uma linha de saída.
 *
 * `C:\pasta\arquivo.txt` ou `C:/pasta/arquivo.txt`. Deliberadamente conservador: exige letra
 * de volume e dois-pontos. Tentar reconhecer caminho relativo aqui transformaria qualquer
 * palavra com barra — uma URL, uma fração, uma opção de linha de comando — em falso link.
 */
const CAMINHO = /\b[A-Za-z]:[\\/][^\s"'<>|*?]+/g;

/**
 * Torna clicável o caminho que um comando imprimiu.
 *
 * É o que liga o texto de volta ao espaço: `Get-ChildItem` cospe caminhos, e sem isto o
 * usuário lê o resultado e tem de navegar até ele à mão — depois de o terminal já saber
 * exatamente onde fica.
 */
function LinhaComCaminhos({
  texto, onAbrir,
}: {
  texto: string;
  onAbrir: (caminho: string) => void;
}) {
  const partes = useMemo(() => {
    const saida: Array<string | { caminho: string }> = [];
    let ultimo = 0;
    for (const achado of texto.matchAll(CAMINHO)) {
      const inicio = achado.index ?? 0;
      if (inicio > ultimo) saida.push(texto.slice(ultimo, inicio));
      // Pontuação final não faz parte do caminho: "está em C:/x/y." termina em ponto.
      const cru = achado[0].replace(/[.,;:)\]]+$/, '');
      saida.push({ caminho: cru.replace(/\\/g, '/') });
      ultimo = inicio + cru.length;
    }
    if (ultimo < texto.length) saida.push(texto.slice(ultimo));
    return saida;
  }, [texto]);

  if (partes.length === 1 && typeof partes[0] === 'string') return <>{texto}</>;

  return (
    <>
      {partes.map((parte, i) =>
        typeof parte === 'string' ? (
          <span key={i}>{parte}</span>
        ) : (
          <button
            key={i}
            type="button"
            className="terminal-caminho"
            title={`Ir para ${parte.caminho}`}
            onClick={() => {
              // Um arquivo leva à PASTA dele: navegar "para dentro de um arquivo" não existe,
              // e o que a pessoa quer ver é onde ele está.
              const alvo = parte.caminho;
              const corte = alvo.lastIndexOf('/');
              const pareceArquivo = /\.[A-Za-z0-9]{1,8}$/.test(alvo);
              onAbrir(pareceArquivo && corte > 2 ? alvo.slice(0, corte) : alvo);
            }}
          >
            {/* Sem abreviar para ".": encurtar aqui esconderia a informação que o comando
                acabou de imprimir, que é exatamente o que se foi buscar ao rodá-lo. */}
            {parte.caminho}
          </button>
        ),
      )}
    </>
  );
}

/**
 * TERMINAL — executar comando na pasta que está aberta.
 *
 * O ganho não é "ter um terminal": é o terminal estar SEMPRE na pasta que você está olhando.
 * Abrir o terminal do sistema e digitar `cd` até chegar onde a interface já está é o atrito
 * que este painel elimina.
 *
 * ⚠️ **Duas limitações reais, ditas em vez de escondidas:**
 *
 * 1. **Não é interativo.** Cada comando é um processo novo, com `stdin` fechado. Programa que
 *    pede entrada recebe EOF e termina. Um REPL aqui sairia vazio; um `vim` travaria. O painel
 *    avisa ANTES de rodar quando reconhece um desses.
 * 2. **`cd` não gruda** — o processo seguinte nasceria na pasta antiga de qualquer jeito. Em
 *    vez de fingir que funcionou, `cd` foi interceptado e passou a **navegar o explorador**.
 *    O terminal e a lista andam juntos, que é o comportamento que a pessoa queria de `cd`.
 */
export function TerminalPanel({ cwd, onNavegar, onMudou, onClose }: Props) {
  const [linhas, setLinhas] = useState<Linha[]>([
    { tipo: 'nota', texto: 'Comando roda na pasta aberta. `cd` navega o explorador. ' +
      'Sem programa interativo (sem REPL, sem editor de tela cheia).' },
  ]);
  const [entrada, setEntrada] = useState('');
  const [shell, setShell] = useState<Shell>('powershell');
  const [shells, setShells] = useState<ShellDisponivel[]>([]);
  const [rodando, setRodando] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [historico, setHistorico] = useState<string[]>(carregarHistorico);
  /** -1 = digitando algo novo; 0+ = navegando o histórico de trás para frente */
  const [posicao, setPosicao] = useState(-1);

  const fim = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);

  const empurrar = useCallback((novas: Linha[]) => {
    setLinhas((atuais) => {
      const juntas = [...atuais, ...novas];
      // Corta pelo começo, nunca pelo fim: o que interessa é sempre o mais recente.
      return juntas.length > MAX_LINHAS ? juntas.slice(juntas.length - MAX_LINHAS) : juntas;
    });
  }, []);

  // Rola para o fim a cada saída nova — sem isso o comando roda fora da vista.
  useEffect(() => {
    fim.current?.scrollIntoView({ block: 'end' });
  }, [linhas]);

  useEffect(() => { campo.current?.focus(); }, []);

  /**
   * Descobre quais interpretadores existem e prefere o **PowerShell 7**.
   *
   * Não é preferência estética: o 5.1 escreve **cp850** quando a saída vai para um cano, e
   * perde travessão, aspas curvas e qualquer caractere fora do latim-1 antes de chegar aqui —
   * medido. O 7 escreve UTF-8 por padrão e o problema some. Quando ele não está instalado, o
   * 5.1 continua servindo e o aviso abaixo explica o que se perde.
   */
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const r = await listShells();
        if (!vivo || r.shells.length === 0) return;
        setShells(r.shells);
        const preferido = r.shells.find((s) => s.id === 'pwsh')
          ?? r.shells.find((s) => s.id === 'powershell')
          ?? r.shells[0];
        setShell(preferido.id);
        if (preferido.id === 'powershell') {
          empurrar([{ tipo: 'nota', texto:
            'PowerShell 5: acento sai certo, mas travessão, aspas curvas e alfabetos não '
            + 'latinos se perdem na saída. Instalar o PowerShell 7 resolve.' }]);
        }
      } catch {
        /* sem a lista, o padrão do 5.1 continua valendo */
      }
    })();
    return () => { vivo = false; };
  }, [empurrar]);

  const executar = useCallback(async (bruto: string) => {
    const comando = bruto.trim();
    if (!comando || ocupado) return;

    setEntrada('');
    setPosicao(-1);
    setHistorico((h) => {
      // Repetição consecutiva não entra: rodar o mesmo comando três vezes não deveria
      // custar três teclas de seta para voltar ao anterior.
      const proximo = h[h.length - 1] === comando ? h : [...h, comando];
      const cortado = proximo.slice(-MAX_HISTORICO);
      try { localStorage.setItem(CHAVE_HISTORICO, JSON.stringify(cortado)); } catch { /* cota */ }
      return cortado;
    });

    // ── limpar ──
    if (/^(cls|clear)$/i.test(comando)) {
      setLinhas([]);
      return;
    }

    // ── cd: navega o explorador (ver o cabeçalho deste arquivo) ──
    const cd = comando.match(/^cd\s*(.*)$/i);
    if (cd) {
      const alvo = cd[1].trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/');
      empurrar([{ tipo: 'comando', texto: `${promptDe(cwd)}> ${comando}` }]);
      if (!alvo || alvo === '~') {
        empurrar([{ tipo: 'nota', texto: 'sem destino — use `cd ..` ou `cd nome-da-pasta`' }]);
        return;
      }
      let destino: string;
      if (alvo === '..') {
        const corte = cwd.lastIndexOf('/');
        destino = corte <= 2 ? `${cwd.slice(0, corte)}/` : cwd.slice(0, corte);
      } else if (/^[A-Za-z]:/.test(alvo) || alvo.startsWith('/')) {
        destino = /^[A-Za-z]:$/.test(alvo) ? `${alvo}/` : alvo;
      } else {
        destino = `${cwd.replace(/\/$/, '')}/${alvo}`;
      }
      empurrar([{ tipo: 'nota', texto: `→ ${destino}` }]);
      onNavegar(destino);
      return;
    }

    if (INTERATIVOS.test(comando)) {
      empurrar([
        { tipo: 'comando', texto: `${promptDe(cwd)}> ${comando}` },
        { tipo: 'erro', texto:
          'Este comando espera um terminal interativo, que não existe aqui — ele sairia vazio ' +
          'ou ficaria pendurado. Rode-o no terminal do sistema (o botão NA PASTA abre o local).' },
      ]);
      return;
    }

    empurrar([{ tipo: 'comando', texto: `${promptDe(cwd)}> ${comando}` }]);
    setOcupado(true);
    const inicio = Date.now();

    try {
      const r = await runCommand({
        cwd,
        command: comando,
        shell,
        onId: setRodando,
        // Uma linha por vez em vez de acumular: um comando longo tem que mostrar progresso
        // enquanto roda, senão não há diferença visível entre "trabalhando" e "travado".
        onLine: (texto) => empurrar([{ tipo: 'saida', texto }]),
      });

      const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
      if (r.omitidas > 0) {
        empurrar([{ tipo: 'nota', texto:
          `${r.omitidas.toLocaleString('pt-BR')} linhas a mais não foram exibidas (teto do host).` }]);
      }
      empurrar([{
        tipo: r.interrompido || r.code !== 0 ? 'erro' : 'nota',
        texto: r.interrompido
          ? `interrompido · ${segundos}s`
          : `código ${r.code} · ${segundos}s`,
      }]);
    } catch (e) {
      empurrar([{ tipo: 'erro', texto: e instanceof Error ? e.message : 'falha ao executar' }]);
    } finally {
      setOcupado(false);
      setRodando(null);
      // O comando pode ter criado, movido ou apagado arquivo. Reler é o que mantém a lista
      // (e a cidade) de acordo com o disco — a alternativa seria o usuário desconfiar do app.
      onMudou();
    }
  }, [cwd, ocupado, shell, empurrar, onNavegar, onMudou]);

  const interromper = useCallback(async () => {
    if (!rodando) return;
    try {
      await killCommand(rodando);
      empurrar([{ tipo: 'nota', texto: '⏹ interrompido' }]);
    } catch {
      empurrar([{ tipo: 'erro', texto: 'não foi possível interromper' }]);
    }
  }, [rodando, empurrar]);

  return (
    <section className="terminal" aria-label="Terminal">
      <header className="terminal-head">
        <span className="terminal-titulo">TERMINAL</span>
        <span className="terminal-cwd" title={cwd}>{promptDe(cwd)}</span>
        <select
          value={shell}
          onChange={(e) => setShell(e.target.value as Shell)}
          disabled={ocupado}
          aria-label="Interpretador"
        >
          {(shells.length ? shells : [
            { id: 'powershell' as const, label: 'PowerShell' },
            { id: 'cmd' as const, label: 'cmd' },
          ]).map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
        {ocupado && (
          <button type="button" className="terminal-parar" onClick={() => void interromper()}>
            ⏹ PARAR
          </button>
        )}
        <button type="button" onClick={() => setLinhas([])} disabled={ocupado}>LIMPAR</button>
        <button type="button" className="terminal-fechar" onClick={onClose} title="Fechar (Ctrl+`)">
          ✕
        </button>
      </header>

      <div className="terminal-saida" role="log" aria-live="polite">
        {linhas.map((l, i) => (
          // Índice como chave é correto aqui: a lista só CRESCE no fim e é cortada no
          // começo; nenhuma linha é reordenada nem editada.
          <p key={i} className="terminal-linha" data-tipo={l.tipo}>
            <LinhaComCaminhos texto={l.texto} onAbrir={onNavegar} />
          </p>
        ))}
        {ocupado && <p className="terminal-linha" data-tipo="nota">rodando…</p>}
        <div ref={fim} />
      </div>

      <form
        className="terminal-entrada"
        onSubmit={(e) => { e.preventDefault(); void executar(entrada); }}
      >
        <span className="terminal-sinal">›</span>
        <input
          ref={campo}
          value={entrada}
          spellCheck={false}
          autoComplete="off"
          placeholder={ocupado ? 'aguardando o comando terminar…' : 'digite um comando'}
          disabled={ocupado}
          aria-label="Comando"
          onChange={(e) => { setEntrada(e.target.value); setPosicao(-1); }}
          onKeyDown={(e) => {
            // Setas percorrem o histórico, como em qualquer shell. `stopPropagation` porque
            // a sessão de arquivos escuta teclas na fase de captura.
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              if (historico.length === 0) return;
              e.preventDefault();
              e.stopPropagation();
              const passo = e.key === 'ArrowUp' ? 1 : -1;
              const nova = Math.min(historico.length - 1, Math.max(-1, posicao + passo));
              setPosicao(nova);
              setEntrada(nova < 0 ? '' : historico[historico.length - 1 - nova]);
            } else if (e.key === 'Escape') {
              // ESC aqui limpa a linha; fechar a sessão inteira porque alguém quis apagar o
              // que digitou seria punir um gesto comum.
              e.stopPropagation();
              setEntrada('');
              setPosicao(-1);
            }
          }}
        />
      </form>
    </section>
  );
}
