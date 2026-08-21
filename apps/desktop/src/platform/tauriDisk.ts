import type { ScannedFile } from './scan';

/**
 * Adaptador de disco nativo (Tauri).
 *
 * Substitui `browserDirectory.ts` quando o app roda empacotado. Mesma responsabilidade — virar
 * `ScannedFile[]` — e por isso `classify.ts` não muda em nada entre os dois. É o teste de que
 * o corte de camada está no lugar certo: trocar de plataforma trocou um arquivo.
 *
 * O acesso ao Tauri é feito por `import()` dinâmico dentro de função, e não por import de topo.
 * Sem isso o bundle web quebraria ao tentar resolver `@tauri-apps/api` no navegador, onde ele
 * não existe. O mesmo build serve para os dois alvos.
 */

export interface Volume {
  id: string;
  label: string;
  mountPoint: string;
  kind: 'fixed' | 'removable' | 'network' | 'unknown';
  totalBytes: number;
  freeBytes: number;
}

interface RawBatch {
  volume_id: string;
  files: Array<{ path: string; size_bytes: number; modified_ms: number }>;
  total_so_far: number;
  done: boolean;
}

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function api() {
  const [core, event] = await Promise.all([
    import(/* @vite-ignore */ '@tauri-apps/api/core'),
    import(/* @vite-ignore */ '@tauri-apps/api/event'),
  ]);
  return { invoke: core.invoke, listen: event.listen };
}

export async function listVolumes(): Promise<Volume[]> {
  const { invoke } = await api();
  const raw = await invoke<Array<Record<string, unknown>>>('list_volumes');
  return raw.map((v) => ({
    id: String(v.id),
    label: String(v.label),
    mountPoint: String(v.mount_point),
    kind: (v.kind as Volume['kind']) ?? 'unknown',
    totalBytes: Number(v.total_bytes ?? 0),
    freeBytes: Number(v.free_bytes ?? 0),
  }));
}

export interface StreamHandlers {
  /** Chamado a cada lote. O front decide quando reconstruir o mundo — não a cada lote. */
  onBatch: (volumeId: string, files: ScannedFile[], totalSoFar: number) => void;
  onDone: (volumeId: string, total: number) => void;
  onError: (message: string) => void;
}

/**
 * Varre um volume, recebendo lotes conforme o disco é lido.
 *
 * Devolve uma função de cancelamento. Cancelar importa: uma varredura de C: pode levar
 * minutos, e prender o usuário nela até o fim seria pior que não ter a função.
 */
export async function scanVolume(
  volume: Volume,
  handlers: StreamHandlers,
): Promise<() => void> {
  const { invoke, listen } = await api();

  const unlisten = await listen<RawBatch>('filecity://scan-batch', (event) => {
    const batch = event.payload;
    if (batch.volume_id !== volume.id) return;

    const files: ScannedFile[] = batch.files.map((f) => ({
      path: f.path,
      sizeBytes: f.size_bytes,
      // O Rust manda epoch em ms; o resto do sistema fala ISO. Converter aqui e não lá mantém
      // o lado nativo entregando o formato mais barato de produzir.
      modifiedAt: new Date(f.modified_ms).toISOString(),
    }));

    if (files.length > 0) handlers.onBatch(batch.volume_id, files, batch.total_so_far);
    if (batch.done) {
      unlisten();
      handlers.onDone(batch.volume_id, batch.total_so_far);
    }
  });

  invoke('scan_volume', { volumeId: volume.id, mountPoint: volume.mountPoint }).catch(
    (error: unknown) => {
      unlisten();
      handlers.onError(error instanceof Error ? error.message : String(error));
    },
  );

  return () => {
    unlisten();
    void invoke('cancel_scan');
  };
}

/** Abre o arquivo no Explorer. Fecha o ciclo: ver na cidade, chegar no disco. */
export async function revealInExplorer(path: string): Promise<void> {
  const { invoke } = await api();
  await invoke('reveal_in_explorer', { path });
}
