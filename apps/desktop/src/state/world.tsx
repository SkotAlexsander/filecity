import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { City, CityLink } from '../domain/city';
import { buildWorld } from '../domain/indexing';
import { loadWorld } from '../domain/world';
import type { TerritoryBounds } from '../domain/layout';
import { foldIntoProjects } from '../platform/scan';
import { pickAndScanDirectory, supportsDirectoryPicker } from '../platform/browserDirectory';
import { isNative, listVolumes, type Volume } from '../platform/nativeDisk';
import { volumeUsage } from '../platform/ingest';
import { api, apiPost, apiToken, apiUrl } from '../platform/api';
import type { IndexedProject } from '../domain/indexing';
import type { PedidoIndexador, RespostaIndexador } from '../workers/indexador';
import { useSettings } from './settings';

/**
 * Mundo em estado, não em constante de módulo.
 *
 * Antes o mundo era montado uma vez na carga do módulo, porque só existiam dados de exemplo.
 * Com indexação de disco real ele precisa poder ser trocado — e a troca não é barata: a
 * geometria fundida de cada cidade é reconstruída e a antiga liberada (dispose no CityMesh).
 * Por isso a troca acontece uma vez por indexação e nunca por render.
 */

export type ScanState =
  | { phase: 'idle' }
  | { phase: 'scanning'; filesFound: number; currentPath: string }
  | { phase: 'error'; message: string };

export interface TerritoryInfo {
  id: string;
  label: string;
  usage: number;
  totalBytes: number;
  freeBytes: number;
}

interface WorldContextValue {
  cities: City[];
  links: CityLink[];
  bounds: TerritoryBounds[];
  territories: TerritoryInfo[];
  /** rótulo da origem: 'exemplo', nome da pasta indexada, ou descrição da carga de teste */
  label: string;
  /** true quando o mundo veio de disco de verdade */
  fromDisk: boolean;
  scan: ScanState;
  /** host respondendo? `null` = modo navegador, onde não há host para responder */
  hostVivo: boolean | null;
  /** mudanças de disco vistas pelo vigia desde a última indexação */
  mudancas: number;
  canIndex: boolean;
  /** true quando roda empacotado: indexa disco inteiro em vez de pedir uma pasta */
  native: boolean;
  indexDirectory: () => Promise<void>;
  indexDisks: () => Promise<void>;
  /** Relê o disco mantendo a origem atual. Usado depois de uma operação que mudou o
   *  filesystem (renomear, excluir) — a cidade tem que voltar a bater com o disco (Lei I). */
  reindex: () => Promise<void>;
  cancelScan: () => void;
  resetToSample: () => void;
}

const WorldContext = createContext<WorldContextValue | null>(null);

/** Rótulo da origem: as letras dos volumes lidos. */
function rotuloDe(volumes: Volume[]): string {
  return volumes.map((v) => v.id).join(' · ') || 'disco';
}

/**
 * Guarda o mundo já classificado para a próxima abertura ser instantânea.
 *
 * ⚠️ Isto **não** acelera a varredura. Ela continua levando os 66 s medidos, porque percorrer
 * o diretório é o custo e, sem o journal de mudanças do NTFS, não há como pular. O que muda é
 * a ESPERA: a cidade aparece na hora com o que foi visto da última vez, e a varredura corrige
 * por trás. Falhar em guardar não é erro do usuário — some em silêncio.
 */
async function guardarCache(projects: IndexedProject[], fileCount: number): Promise<void> {
  try {
    await apiPost('/api/cache', { projects, fileCount, gravadoEm: Date.now() });
  } catch {
    /* cache é conveniência, nunca requisito */
  }
}

export function WorldProvider({ children }: { children: ReactNode }) {
  const initial = useMemo(
    () => loadWorld(typeof window === 'undefined' ? '' : window.location.search),
    [],
  );

  const [world, setWorld] = useState(initial);
  const [fromDisk, setFromDisk] = useState(false);
  const [scan, setScan] = useState<ScanState>({ phase: 'idle' });
  const [territories, setTerritories] = useState<TerritoryInfo[]>([]);
  const [hostVivo, setHostVivo] = useState<boolean | null>(null);
  const [mudancas, setMudancas] = useState(0);
  const cancelRef = useRef<(() => void) | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const { settings } = useSettings();

  // Ref e não dependência: `indexDisks` precisa da lista mais recente sem trocar de identidade
  // a cada mudança de configuração — trocar reiniciaria efeitos que dependem dela.
  // Sincronizada por efeito, não por atribuição durante o render: escrever em ref no corpo do
  // componente é leitura/escrita fora do fluxo do React e quebra em render concorrente.
  const skipVolumesRef = useRef(settings.skipVolumes);
  useEffect(() => {
    skipVolumesRef.current = settings.skipVolumes;
  }, [settings.skipVolumes]);

  /**
   * SAÚDE DO HOST — medida, não afirmada.
   *
   * O topo dizia "SISTEMA · ONLINE" em texto cravado. Se o host morresse, a tela continuava
   * garantindo que estava tudo bem enquanto nada mais respondia. É o mesmo defeito que este
   * arquivo já apontava nos medidores de CPU: *um medidor que não mede é pior que um ausente,
   * porque ele afirma.*
   *
   * 4 s de intervalo: rápido o bastante para o usuário perceber a queda, lento o bastante para
   * não competir com a varredura pela mesma thread do servidor.
   */
  useEffect(() => {
    if (!isNative()) {
      setHostVivo(null);
      return;
    }
    let vivo = true;
    async function bater() {
      try {
        const r = await api('/api/volumes');
        if (vivo) setHostVivo(r.ok);
      } catch {
        if (vivo) setHostVivo(false);
      }
    }
    void bater();
    const timer = window.setInterval(bater, 4000);
    return () => {
      vivo = false;
      window.clearInterval(timer);
    };
  }, []);

  /**
   * ABERTURA INSTANTÂNEA — o mundo da última vez, enquanto o disco não responde.
   *
   * Sem isto, abrir o app dava o mundo de exemplo e um botão de indexar que custa 66 s. Com
   * o cache, a cidade que você fechou ontem está na tela antes de você soltar o mouse.
   *
   * ⚠️ Fica explícito no rótulo que é uma leitura antiga. Mostrar disco velho como se fosse o
   * atual seria afirmar mais do que se sabe (Lei I).
   */
  useEffect(() => {
    if (!isNative()) return;
    let vivo = true;

    (async () => {
      try {
        const r = await api('/api/cache');
        if (!vivo || !r.ok) return;
        const dados = await r.json();
        if (!dados?.presente || !Array.isArray(dados.projects) || dados.projects.length === 0) {
          return;
        }
        // Se o usuário já mandou indexar antes da resposta do cache, o cache PERDE: ele é o
        // estado antigo, e sobrescrever o novo seria andar para trás.
        setWorld((atual) => {
          if (atual !== initial) return atual;
          const quando = new Date(dados.gravadoEm ?? Date.now());
          return {
            ...buildWorld(dados.projects as IndexedProject[], Date.now()),
            label: `última leitura · ${quando.toLocaleDateString('pt-BR')}`,
          };
        });
        setFromDisk(true);

        const volumes = await listVolumes().catch(() => [] as Volume[]);
        if (vivo && volumes.length) {
          setTerritories(volumes.filter((v) => v.totalBytes > 0).map((v) => ({
            id: v.id, label: v.label, usage: volumeUsage(v),
            totalBytes: v.totalBytes, freeBytes: v.freeBytes,
          })));
        }
      } catch {
        /* sem cache é o caso normal na primeira abertura */
      }
    })();

    return () => { vivo = false; };
  }, [initial]);

  /**
   * VIGIA — a cidade deixa de ser fotografia.
   *
   * `ReadDirectoryChangesW` do lado do host avisa quando algo muda; aqui só se conta e se
   * republica. **Não** reindexa sozinho: a varredura custa 66 s e dispará-la porque um log
   * mudou seria trocar um problema por outro. Quem usa isto de imediato é a lista de arquivos
   * aberta, que recarrega a pasta afetada — e o contador, que oferece a reindexação.
   */
  const [volumesConhecidos, setVolumesConhecidos] = useState<string[]>([]);

  /**
   * Quais volumes existem — independente de ter indexado.
   *
   * Listar volumes é instantâneo (uma chamada à API do Windows). O vigia precisa disso, e
   * amarrá-lo à indexação era um erro que a bancada pegou: a sessão de arquivos navega por
   * caminho digitado sem indexar nada, e ali o vigia simplesmente nunca ligava — arquivo
   * criado por fora não aparecia, que é justamente o caso que o vigia existe para resolver.
   */
  useEffect(() => {
    if (!isNative()) return;
    let vivo = true;
    void listVolumes()
      .then((vs) => {
        if (vivo) setVolumesConhecidos(vs.filter((v) => v.totalBytes > 0).map((v) => v.id));
      })
      .catch(() => { /* sem host, o efeito de saúde já denuncia */ });
    return () => { vivo = false; };
  }, []);

  useEffect(() => {
    if (!isNative() || volumesConhecidos.length === 0) return;

    const montagens = volumesConhecidos.map((id) => `${id}/`).join(',');
    const fonte = new EventSource(apiUrl(`/api/watch?mounts=${encodeURIComponent(montagens)}`));

    fonte.onmessage = (evento) => {
      try {
        const lote = JSON.parse(evento.data) as {
          volume?: string; total?: number; changes?: Array<{ path: string; kind: string }>;
        };
        const mudou = lote.changes ?? [];
        if (mudou.length === 0) return;
        setMudancas((n) => n + (lote.total ?? mudou.length));
        // Publica no `window` para quem estiver olhando uma pasta específica reagir sem que
        // este contexto precise conhecer a lista de arquivos aberta.
        window.dispatchEvent(new CustomEvent('filecity:mudou', { detail: lote }));
      } catch {
        /* lote malformado não derruba o vigia */
      }
    };
    // Erro de SSE inclui o fechamento normal; sem host o efeito de saúde já denuncia.
    fonte.onerror = () => { /* silencioso de propósito */ };

    return () => fonte.close();
  }, [volumesConhecidos]);

  /**
   * Varre todos os volumes e monta o mundo enquanto lê — **num worker**.
   *
   * A thread principal não classifica mais nada. Isso não é gosto de arquitetura: com o `C:`
   * desta máquina (826 mil arquivos), uma reconstrução custava 1,4 s, dos quais 1.149 ms eram
   * a classificação. Rodava aqui, com a interface parada, a cada lote da varredura.
   *
   * Daqui em diante o worker entrega o mundo JÁ CLASSIFICADO e este lado só faz `buildWorld`
   * (14 ms medidos) e desenha. Volumes continuam sendo lidos em SÉRIE lá dentro: dois discos
   * ao mesmo tempo competem pela mesma fila de I/O e o total demora mais.
   */
  const indexDisks = useCallback(async () => {
    setScan({ phase: 'scanning', filesFound: 0, currentPath: '' });

    try {
      const volumes = await listVolumes();
      // Volume desmarcado nas configurações é pulado. Num PC com HD externo ou disco de rede,
      // varrer tudo sempre é a diferença entre segundos e muitos minutos.
      const usable = volumes.filter(
        (v) => v.totalBytes > 0 && !skipVolumesRef.current.includes(v.id),
      );
      if (usable.length === 0) {
        setScan({
          phase: 'error',
          message: volumes.length
            ? 'Todos os volumes estão desmarcados em Configurações.'
            : 'Nenhum volume encontrado.',
        });
        return;
      }

      setTerritories(
        usable.map((v: Volume) => ({
          id: v.id,
          label: v.label,
          usage: volumeUsage(v),
          totalBytes: v.totalBytes,
          freeBytes: v.freeBytes,
        })),
      );

      // Um worker por indexação, encerrado ao fim. Reaproveitar entre varreduras exigiria
      // limpar o estado interno dele por mensagem — mais código para economizar os poucos
      // milissegundos de criar um worker.
      workerRef.current?.terminate();
      const worker = new Worker(new URL('../workers/indexador.ts', import.meta.url), {
        type: 'module',
      });
      workerRef.current = worker;

      await new Promise<void>((resolve) => {
        worker.onmessage = (evento: MessageEvent<RespostaIndexador>) => {
          const resposta = evento.data;

          if (resposta.tipo === 'progresso') {
            const agora = Date.now();
            setWorld({ ...buildWorld(resposta.projects, agora), label: rotuloDe(usable) });
            setFromDisk(true);
            setScan({
              phase: 'scanning',
              filesFound: resposta.fileCount,
              currentPath: `${resposta.volumeId} · ${resposta.lidos.toLocaleString('pt-BR')}`,
            });
            return;
          }

          if (resposta.tipo === 'fim') {
            const agora = Date.now();
            setWorld({ ...buildWorld(resposta.projects, agora), label: rotuloDe(usable) });
            setFromDisk(true);
            setScan({ phase: 'idle' });
            // A contagem do vigia recomeça: o que ele viu já entrou nesta leitura.
            setMudancas(0);
            // Guarda o mundo classificado para a próxima abertura ser instantânea.
            // Não guarda a lista crua: 826 mil entradas custariam mais para serializar do
            // que a varredura inteira custa para rodar.
            void guardarCache(resposta.projects, resposta.fileCount);
            worker.terminate();
            if (workerRef.current === worker) workerRef.current = null;
            resolve();
            return;
          }

          if (resposta.tipo === 'erro') {
            setScan({ phase: 'error', message: resposta.mensagem });
            worker.terminate();
            if (workerRef.current === worker) workerRef.current = null;
            resolve();
            return;
          }

          // cancelado
          setScan({ phase: 'idle' });
          worker.terminate();
          if (workerRef.current === worker) workerRef.current = null;
          resolve();
        };

        worker.onerror = (e) => {
          setScan({ phase: 'error', message: e.message || 'o indexador falhou' });
          worker.terminate();
          if (workerRef.current === worker) workerRef.current = null;
          resolve();
        };

        const pedido: PedidoIndexador = {
          tipo: 'iniciar',
          token: apiToken(),
          volumes: usable.map((v) => ({ id: v.id, mountPoint: v.mountPoint })),
        };
        worker.postMessage(pedido);
      });
    } catch (error) {
      setScan({
        phase: 'error',
        message: error instanceof Error ? error.message : 'Falha ao ler os discos.',
      });
    }
  }, []);

  const cancelScan = useCallback(() => {
    const worker = workerRef.current;
    if (worker) {
      const pedido: PedidoIndexador = { tipo: 'cancelar' };
      worker.postMessage(pedido);
    }
    // O `cancelRef` continua servindo ao modo navegador, que não usa worker.
    cancelRef.current?.();
    cancelRef.current = null;
    setScan({ phase: 'idle' });
  }, []);

  const indexDirectory = useCallback(async () => {
    setScan({ phase: 'scanning', filesFound: 0, currentPath: '' });
    try {
      const result = await pickAndScanDirectory((progress) =>
        setScan({ phase: 'scanning', ...progress }),
      );

      // Cancelamento não é erro: volta ao repouso sem mexer no mundo atual.
      if (!result) {
        setScan({ phase: 'idle' });
        return;
      }

      if (result.files.length === 0) {
        setScan({
          phase: 'error',
          message: 'Nenhum arquivo indexável nessa pasta.',
        });
        return;
      }

      const now = Date.now();
      const projects = foldIntoProjects(result.files, { now });
      const built = buildWorld(projects, now);
      const suffix = result.truncated ? ' (truncado)' : '';

      setWorld({ ...built, label: `${result.rootName}${suffix}` });
      setFromDisk(true);
      setScan({ phase: 'idle' });
    } catch (error) {
      setScan({
        phase: 'error',
        message: error instanceof Error ? error.message : 'Falha ao indexar.',
      });
    }
  }, []);

  /**
   * Relê a origem atual. Só faz sentido depois de indexar de disco — no mundo de exemplo não
   * há o que reler, e no modo navegador reindexar exigiria o usuário escolher a pasta de novo
   * (o handle não sobrevive), o que seria pior que não atualizar.
   */
  const reindex = useCallback(async () => {
    if (!fromDisk || !isNative()) return;
    await indexDisks();
  }, [fromDisk, indexDisks]);

  const resetToSample = useCallback(() => {
    cancelRef.current?.();
    cancelRef.current = null;
    setWorld(initial);
    setFromDisk(false);
    setTerritories([]);
    setScan({ phase: 'idle' });
  }, [initial]);

  const value = useMemo<WorldContextValue>(
    () => ({
      cities: world.cities,
      links: world.links,
      bounds: world.bounds,
      territories,
      label: world.label,
      fromDisk,
      scan,
      hostVivo,
      mudancas,
      canIndex: isNative() || supportsDirectoryPicker(),
      native: isNative(),
      indexDirectory,
      indexDisks,
      reindex,
      cancelScan,
      resetToSample,
    }),
    [
      world, territories, fromDisk, scan, hostVivo, mudancas,
      indexDirectory, indexDisks, reindex, cancelScan, resetToSample,
    ],
  );

  return <WorldContext.Provider value={value}>{children}</WorldContext.Provider>;
}

export function useWorld() {
  const ctx = useContext(WorldContext);
  if (!ctx) throw new Error('useWorld precisa de WorldProvider');
  return ctx;
}
