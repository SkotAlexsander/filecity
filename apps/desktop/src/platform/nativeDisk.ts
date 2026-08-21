import { api, apiPost, apiUrl } from './api';
import type { ScannedFile } from './scan';

/**
 * Adaptador de disco nativo (host Python).
 *
 * Substitui `tauriDisk.ts` enquanto o backend Rust não puder ser compilado — ver
 * `host/servidor.py` para o motivo (Smart App Control). O contrato é idêntico ao que o
 * Tauri expunha, então `classify.ts` e `world.tsx` não sabem qual dos dois está embaixo.
 * É o teste de que o corte de camada está no lugar certo: trocar o backend inteiro trocou
 * um arquivo.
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

declare global {
  interface Window {
    __FILECITY_NATIVE__?: boolean;
  }
}

/** O host injeta a marca ao servir o index.html. No navegador ela não existe e o app cai
 *  no seletor de pasta. */
export function isNative(): boolean {
  return typeof window !== 'undefined' && window.__FILECITY_NATIVE__ === true;
}

export async function listVolumes(): Promise<Volume[]> {
  const resposta = await api('/api/volumes');
  if (!resposta.ok) throw new Error(`falha ao listar volumes (${resposta.status})`);

  const bruto: Array<Record<string, unknown>> = await resposta.json();
  return bruto.map((v) => ({
    id: String(v.id),
    label: String(v.label),
    mountPoint: String(v.mount_point),
    kind: (v.kind as Volume['kind']) ?? 'unknown',
    totalBytes: Number(v.total_bytes ?? 0),
    freeBytes: Number(v.free_bytes ?? 0),
  }));
}

export interface StreamHandlers {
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
  const url = `/api/scan?volume=${encodeURIComponent(volume.id)}&mount=${encodeURIComponent(volume.mountPoint)}`;
  const fonte = new EventSource(apiUrl(url));
  let encerrado = false;

  const fechar = () => {
    if (encerrado) return;
    encerrado = true;
    fonte.close();
  };

  fonte.onmessage = (evento) => {
    const lote: RawBatch = JSON.parse(evento.data);
    if (lote.volume_id !== volume.id) return;

    const arquivos: ScannedFile[] = lote.files.map((f) => ({
      path: f.path,
      sizeBytes: f.size_bytes,
      // O host manda epoch em ms; o resto do sistema fala ISO. Converter aqui mantém o
      // lado nativo entregando o formato mais barato de produzir.
      modifiedAt: new Date(f.modified_ms).toISOString(),
    }));

    if (arquivos.length > 0) handlers.onBatch(lote.volume_id, arquivos, lote.total_so_far);

    if (lote.done) {
      fechar();
      handlers.onDone(lote.volume_id, lote.total_so_far);
    }
  };

  fonte.onerror = () => {
    // EventSource dispara erro também no fechamento normal do fluxo. Sem esta guarda, o
    // fim bem-sucedido de toda varredura apareceria como falha na tela.
    if (encerrado) return;
    fechar();
    handlers.onError('conexão com o host caiu durante a varredura');
  };

  return () => {
    fechar();
    void api('/api/cancel', { method: 'POST' });
  };
}

/** Abre o arquivo no explorador. Fecha o ciclo: ver na cidade, chegar no disco. */
export async function revealInExplorer(path: string): Promise<void> {
  await apiPost('/api/reveal', { path });
}
