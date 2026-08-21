/// <reference lib="webworker" />
import type { IndexedProject } from '../domain/indexing';
import { VolumeIncremental } from '../platform/classify';
import type { ScannedFile } from '../platform/scan';

/**
 * INDEXADOR — varredura e classificação fora da thread principal.
 *
 * O motivo é uma medição, não uma preferência de arquitetura. Com o `C:` desta máquina
 * (826 mil arquivos), uma reconstrução custava **1,4 s**, dos quais 1.149 ms eram
 * `classifyVolume`. Isso rodava na thread da interface, e se repetia a cada lote durante a
 * varredura inteira — a cidade congelava mais de um segundo, dezenas de vezes seguidas.
 *
 * Aqui dentro nada disso encosta na interface. O worker é dono de três coisas:
 *
 *   1. o `EventSource` da varredura (funciona em worker; é a especificação, não sorte)
 *   2. a árvore incremental por volume (`VolumeIncremental`) — sobrevive entre lotes
 *   3. o corte de cidade
 *
 * O que atravessa a fronteira é o resultado JÁ classificado: ~32 mil objetos simples em vez
 * dos 826 mil arquivos crus. Mandar a lista crua para o outro lado só teria mudado o lugar
 * onde a thread principal trava.
 *
 * `buildWorld` (14 ms) e a geometria continuam do lado de lá, porque produzem objetos do
 * three.js que não atravessam clone estrutural.
 */

export interface VolumeParaVarrer {
  id: string;
  mountPoint: string;
}

export type PedidoIndexador =
  | { tipo: 'iniciar'; volumes: VolumeParaVarrer[]; token: string; intervaloMs?: number }
  | { tipo: 'cancelar' };

export type RespostaIndexador =
  | { tipo: 'progresso'; projects: IndexedProject[]; fileCount: number; volumeId: string; lidos: number }
  | { tipo: 'fim'; projects: IndexedProject[]; fileCount: number }
  | { tipo: 'erro'; mensagem: string }
  | { tipo: 'cancelado' };

interface LoteBruto {
  volume_id: string;
  files: Array<{ path: string; size_bytes: number; modified_ms: number }>;
  total_so_far: number;
  done: boolean;
}

const escopo = self as unknown as DedicatedWorkerGlobalScope;

/** Ritmo mínimo entre avisos de progresso. Cada aviso serializa o mundo inteiro; mandar a
 *  cada lote gastaria mais tempo copiando do que classificando. */
const INTERVALO_PADRAO_MS = 900;

const volumes = new Map<string, VolumeIncremental>();
let cancelado = false;
let fonteAtual: EventSource | null = null;

function projetosDeTodos(agora: number): { projects: IndexedProject[]; fileCount: number } {
  const projects: IndexedProject[] = [];
  let fileCount = 0;
  for (const incremental of volumes.values()) {
    const r = incremental.resultado(agora);
    projects.push(...r.projects);
    fileCount += r.fileCount;
  }
  return { projects, fileCount };
}

function varrerVolume(
  volume: VolumeParaVarrer,
  token: string,
  intervaloMs: number,
): Promise<void> {
  return new Promise((resolve) => {
    const incremental = new VolumeIncremental(volume.id);
    volumes.set(volume.id, incremental);

    // Token na query e não em cabeçalho: `EventSource` não aceita cabeçalho nenhum, por
    // especificação. O worker também não enxerga `window`, então o token vem na mensagem
    // de início em vez de ser lido do documento.
    const url =
      `/api/scan?volume=${encodeURIComponent(volume.id)}` +
      `&mount=${encodeURIComponent(volume.mountPoint)}` +
      `&token=${encodeURIComponent(token)}`;

    const fonte = new EventSource(url);
    fonteAtual = fonte;
    let encerrado = false;
    let ultimoAviso = 0;
    let ritmo = intervaloMs;

    const fechar = () => {
      if (encerrado) return;
      encerrado = true;
      fonte.close();
      if (fonteAtual === fonte) fonteAtual = null;
    };

    fonte.onmessage = (evento) => {
      if (cancelado) {
        fechar();
        resolve();
        return;
      }

      const lote: LoteBruto = JSON.parse(evento.data);
      if (lote.volume_id !== volume.id) return;

      if (lote.files.length > 0) {
        const arquivos: ScannedFile[] = lote.files.map((f) => ({
          path: f.path,
          sizeBytes: f.size_bytes,
          // O host manda epoch em ms; o resto do sistema fala ISO.
          modifiedAt: new Date(f.modified_ms).toISOString(),
        }));
        incremental.adicionar(arquivos);
      }

      const agora = Date.now();
      if (agora - ultimoAviso >= ritmo || lote.done) {
        const { projects, fileCount } = projetosDeTodos(agora);
        const resposta: RespostaIndexador = {
          tipo: 'progresso', projects, fileCount,
          volumeId: volume.id, lidos: lote.total_so_far,
        };
        escopo.postMessage(resposta);

        /**
         * Ritmo AJUSTADO pelo custo medido, não fixo.
         *
         * Cada aviso serializa o mundo inteiro: com 179 projetos e centenas de prédios cada,
         * são dezenas de milhares de objetos copiados — e a cópia é paga dos DOIS lados, aqui
         * e na thread da interface que recebe. Num disco grande, avisar de 900 em 900 ms fazia
         * o outro lado passar mais tempo desempacotando do que desenhando.
         *
         * Cresce rápido e encolhe devagar: subir devagar e descer rápido produziria oscilação
         * visível no ritmo com que a cidade aparece.
         */
        const custo = Date.now() - agora;
        ritmo = custo > 200
          ? Math.min(ritmo * 2, 5000)
          : Math.max(intervaloMs, ritmo * 0.85);
        ultimoAviso = Date.now();
      }

      if (lote.done) {
        fechar();
        resolve();
      }
    };

    fonte.onerror = () => {
      // `EventSource` também dispara erro no fechamento normal do fluxo. Sem esta guarda, o
      // fim bem-sucedido de toda varredura apareceria como falha.
      if (encerrado) return;
      fechar();
      escopo.postMessage({
        tipo: 'erro',
        mensagem: `a leitura de ${volume.id} foi interrompida`,
      } satisfies RespostaIndexador);
      resolve();
    };
  });
}

escopo.onmessage = async (evento: MessageEvent<PedidoIndexador>) => {
  const pedido = evento.data;

  if (pedido.tipo === 'cancelar') {
    cancelado = true;
    fonteAtual?.close();
    fonteAtual = null;
    escopo.postMessage({ tipo: 'cancelado' } satisfies RespostaIndexador);
    return;
  }

  if (pedido.tipo !== 'iniciar') return;

  cancelado = false;
  volumes.clear();

  try {
    // Em SÉRIE, não em paralelo: dois discos lendo ao mesmo tempo competem pela mesma fila de
    // I/O e o total demora mais — além de embaralhar a ordem em que as regiões do mapa
    // aparecem, e o usuário perder a noção de qual disco está sendo lido.
    for (const volume of pedido.volumes) {
      if (cancelado) break;
      await varrerVolume(volume, pedido.token, pedido.intervaloMs ?? INTERVALO_PADRAO_MS);
    }

    if (cancelado) {
      escopo.postMessage({ tipo: 'cancelado' } satisfies RespostaIndexador);
      return;
    }

    const { projects, fileCount } = projetosDeTodos(Date.now());
    escopo.postMessage({ tipo: 'fim', projects, fileCount } satisfies RespostaIndexador);
  } catch (erro) {
    escopo.postMessage({
      tipo: 'erro',
      mensagem: erro instanceof Error ? erro.message : 'falha ao indexar',
    } satisfies RespostaIndexador);
  }
};
