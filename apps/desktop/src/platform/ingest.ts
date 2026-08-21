import type { City, CityLink } from '../domain/city';
import { buildWorld } from '../domain/indexing';
import type { TerritoryBounds } from '../domain/layout';
import { classifyVolume } from './classify';
import type { ScannedFile } from './scan';
import type { Volume } from './nativeDisk';

/**
 * INGESTÃO PROGRESSIVA.
 *
 * O problema: a varredura entrega lotes de 2000 arquivos a cada poucos milissegundos, e
 * reconstruir o mundo a cada lote é impensável — classificar + montar geometria de disco
 * inteiro custa centenas de milissegundos, então a UI congelaria e ainda mostraria menos
 * quadros do que se não mostrasse nada.
 *
 * A solução não é "reconstruir a cada N lotes": o custo de reconstruir CRESCE com o total
 * acumulado, então um intervalo fixo fica cada vez mais caro e a UI trava progressivamente.
 * O ritmo aqui é por ORÇAMENTO DE TEMPO — reconstrói quando passou tempo suficiente desde a
 * última vez E a última reconstrução coube no orçamento. Varredura lenta atualiza direto,
 * varredura rápida espaça sozinha.
 */

const MIN_INTERVAL_MS = 400;
/** Se uma reconstrução passar disto, o intervalo dobra até ela voltar a caber. */
const BUDGET_MS = 120;

export interface WorldSnapshot {
  cities: City[];
  links: CityLink[];
  bounds: TerritoryBounds[];
  label: string;
}

export interface IngestState {
  /** arquivos vistos por volume, acumulados */
  filesByVolume: Map<string, ScannedFile[]>;
  volumes: Map<string, Volume>;
  lastBuildAt: number;
  interval: number;
  totalFiles: number;
}

export function newIngest(): IngestState {
  return {
    filesByVolume: new Map(),
    volumes: new Map(),
    lastBuildAt: 0,
    interval: MIN_INTERVAL_MS,
    totalFiles: 0,
  };
}

export function registerVolume(state: IngestState, volume: Volume) {
  state.volumes.set(volume.id, volume);
  if (!state.filesByVolume.has(volume.id)) state.filesByVolume.set(volume.id, []);
}

export function absorb(state: IngestState, volumeId: string, files: ScannedFile[]) {
  const bucket = state.filesByVolume.get(volumeId);
  if (bucket) bucket.push(...files);
  else state.filesByVolume.set(volumeId, [...files]);
  state.totalFiles += files.length;
}

/** true quando vale a pena reconstruir agora. `force` no fim da varredura. */
export function shouldRebuild(state: IngestState, now: number, force = false): boolean {
  if (force) return true;
  return now - state.lastBuildAt >= state.interval;
}

export function rebuild(state: IngestState, now: number): WorldSnapshot {
  const started = Date.now();

  const projects = [...state.filesByVolume.entries()].flatMap(([volumeId, files]) =>
    files.length === 0 ? [] : classifyVolume(files, { territoryId: volumeId, now }).projects,
  );

  const world = buildWorld(projects, now);
  const elapsed = Date.now() - started;

  // Ajuste do ritmo pelo custo medido, não por chute. Cresce rápido quando estoura o
  // orçamento, encolhe devagar — subir devagar e descer rápido produziria oscilação visível.
  state.interval =
    elapsed > BUDGET_MS
      ? Math.min(state.interval * 2, 6000)
      : Math.max(MIN_INTERVAL_MS, state.interval * 0.85);
  state.lastBuildAt = Date.now();

  const volumeLabels = [...state.volumes.values()].map((v) => v.id).join(' · ');

  return {
    ...world,
    label: volumeLabels || 'disco',
  };
}

/** Uso do volume, 0..1. Alimenta a cor da fronteira do território. */
export function volumeUsage(volume: Volume): number {
  if (volume.totalBytes <= 0) return 0;
  return 1 - volume.freeBytes / volume.totalBytes;
}
