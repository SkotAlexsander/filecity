import { api, apiPost } from './api';

/**
 * Cliente do terminal.
 *
 * O host devolve **NDJSON** — um objeto JSON por linha — e não SSE, porque `EventSource` só
 * faz GET e este precisa ser POST: POST com corpo JSON dispara verificação prévia entre
 * origens no navegador, e é isso que impede uma página qualquer de disparar comandos na
 * porta de loopback do app.
 *
 * ⚠️ **Não é um terminal interativo.** Não há PTY do outro lado: `stdin` está fechado, então
 * programa que peça entrada recebe EOF e termina. REPL e editor de tela cheia não funcionam —
 * de propósito, porque falhar na hora é melhor que pendurar o painel para sempre.
 */

/** `pwsh` é o PowerShell 7 — escreve UTF-8 por padrão e não sofre o limite da cp850. */
export type Shell = 'pwsh' | 'powershell' | 'cmd';

export interface ResultadoComando {
  code: number;
  /** linhas que passaram do teto do host e não foram enviadas */
  omitidas: number;
  /** true quando o fluxo acabou sem o host anunciar o fim (app fechando, host caiu) */
  interrompido: boolean;
}

interface Opcoes {
  cwd: string;
  command: string;
  shell: Shell;
  /** id do processo, para o botão de interromper. Chega antes da primeira linha de saída. */
  onId: (id: string) => void;
  onLine: (linha: string) => void;
  sinal?: AbortSignal;
}

export async function runCommand(opcoes: Opcoes): Promise<ResultadoComando> {
  const resposta = await api('/api/exec', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cwd: opcoes.cwd, command: opcoes.command, shell: opcoes.shell,
    }),
    signal: opcoes.sinal,
  });

  if (!resposta.ok || !resposta.body) {
    const corpo = await resposta.json().catch(() => null);
    throw new Error(corpo?.error ?? `falha ao executar (${resposta.status})`);
  }

  const leitor = resposta.body.getReader();
  const decodificador = new TextDecoder();
  let pendente = '';
  let resultado: ResultadoComando = { code: -1, omitidas: 0, interrompido: true };

  /** Uma linha completa do fluxo. Fora do laço para não repetir o `catch`. */
  function processar(linha: string) {
    if (!linha.trim()) return;
    let evento: { id?: string; out?: string; done?: boolean; code?: number; omitidas?: number };
    try {
      evento = JSON.parse(linha);
    } catch {
      // Linha quebrada não pode derrubar a sessão inteira: o resto da saída ainda vale.
      opcoes.onLine(linha);
      return;
    }
    if (evento.id) opcoes.onId(evento.id);
    if (typeof evento.out === 'string') opcoes.onLine(evento.out);
    if (evento.done) {
      resultado = {
        code: evento.code ?? 0,
        omitidas: evento.omitidas ?? 0,
        interrompido: false,
      };
    }
  }

  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    // `stream: true` porque um caractere multibyte pode ser partido entre dois pedaços —
    // sem isso, acento no meio da saída vira lixo de vez em quando, sem padrão aparente.
    pendente += decodificador.decode(value, { stream: true });

    let corte = pendente.indexOf('\n');
    while (corte >= 0) {
      processar(pendente.slice(0, corte));
      pendente = pendente.slice(corte + 1);
      corte = pendente.indexOf('\n');
    }
  }
  processar(pendente);

  return resultado;
}

/** Interrompe um comando em andamento. O host mata a árvore inteira, não só o interpretador. */
export async function killCommand(id: string): Promise<void> {
  await apiPost('/api/exec/kill', { id });
}
