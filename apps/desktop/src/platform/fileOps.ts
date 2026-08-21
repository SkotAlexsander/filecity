/**
 * Operações de arquivo contra o host.
 *
 * Só funciona em modo nativo (`isNative()`). No navegador não há caminho absoluto — a File
 * System Access API entrega um handle opaco, de propósito — então quem chama precisa checar
 * antes e esconder as ações, em vez de oferecer um botão que sempre falha.
 */

import { api, apiPost } from './api';

export interface FolderEntry {
  name: string;
  kind: 'folder' | 'file';
  path: string;
  size_bytes: number;
  /** epoch ms; 0 quando o item não pôde ser lido */
  modified_ms: number;
  /** atributo oculto ou de sistema do Windows */
  oculto?: boolean;
  somente_leitura?: boolean;
  /** junction, symlink ou arquivo do OneDrive ainda na nuvem */
  atalho?: boolean;
  /** o `stat` falhou: nome e tipo valem, tamanho e data não */
  ilegivel?: boolean;
}

export type FileContent =
  | {
      kind: 'folder';
      readable: true;
      entries: FolderEntry[];
      /** quantos itens a pasta tem de verdade — `entries` pode ser um corte */
      total: number;
      truncated: boolean;
    }
  | { kind: 'folder'; readable: false; reason: string }
  | {
      kind: 'file';
      readable: true;
      editable: boolean;
      path: string;
      name: string;
      content: string;
      encoding: string;
      lines: number;
      size_bytes: number;
      modified_ms: number;
      extension: string;
    }
  | {
      kind: 'file';
      readable: false;
      reason: string;
      path?: string;
      name?: string;
      size_bytes?: number;
      extension?: string;
    };

async function comoJson<T>(resposta: Response): Promise<T> {
  const corpo = await resposta.json().catch(() => null);
  if (!resposta.ok) {
    // A mensagem do host é escrita em português e diz a causa; um "HTTP 403" na tela não
    // ajudaria ninguém a entender que o arquivo estava aberto em outro programa.
    throw new Error(corpo?.error ?? `falha (${resposta.status})`);
  }
  return corpo as T;
}

export async function readPath(path: string): Promise<FileContent> {
  return comoJson<FileContent>(await api(`/api/file?path=${encodeURIComponent(path)}`));
}

export async function saveFile(path: string, content: string): Promise<void> {
  await comoJson(
    await apiPost('/api/file', { path, content }),
  );
}

export async function renamePath(path: string, name: string): Promise<{ path: string }> {
  return comoJson<{ path: string }>(
    await apiPost('/api/rename', { path, name }),
  );
}

/** Manda para a lixeira — nunca apaga de vez (Lei XIX). */
export async function trashPath(path: string): Promise<void> {
  await comoJson(
    await apiPost('/api/delete', { path }),
  );
}

export async function openWithSystem(path: string): Promise<void> {
  await comoJson(
    await apiPost('/api/open', { path }),
  );
}

export async function revealInExplorer(path: string): Promise<void> {
  await comoJson(
    await apiPost('/api/reveal', { path }),
  );
}

/** Cria arquivo vazio ou pasta ao lado do alvo (ou dentro dele, se for pasta). */
export async function createEntry(
  parent: string,
  name: string,
  kind: 'file' | 'folder',
): Promise<{ path: string }> {
  return comoJson<{ path: string }>(
    await apiPost('/api/create', { parent, name, kind }),
  );
}

export interface SystemResources {
  cpu: number | null;
  ram: number | null;
  disco: number | null;
  ram_total_bytes?: number;
  disco_total_bytes?: number;
}

export async function readResources(): Promise<SystemResources> {
  return comoJson<SystemResources>(await api('/api/resources'));
}

/** Move um item para dentro de outra pasta. Atravessa volumes (aí vira cópia + exclusão). */
export async function movePath(path: string, into: string): Promise<{ path: string }> {
  return comoJson<{ path: string }>(await apiPost('/api/move', { path, into }));
}

export interface TamanhoPasta {
  path: string;
  bytes: number;
  files: number;
  /** false quando o host esgotou o orçamento de tempo ou esbarrou em pasta sem permissão */
  completo: boolean;
}

/**
 * Tamanho recursivo de uma pasta.
 *
 * ⚠️ Pode voltar **incompleto**, e quem exibe precisa dizer isso. O host soma por até 1,5 s e
 * devolve o que deu — meio número declarado vale mais que uma ampulheta sem fim, mas um número
 * parcial exibido como se fosse total seria pior que os dois.
 */
export async function folderSize(path: string): Promise<TamanhoPasta> {
  return comoJson<TamanhoPasta>(await api(`/api/size?path=${encodeURIComponent(path)}`));
}

export interface ShellDisponivel {
  id: 'pwsh' | 'powershell' | 'cmd';
  label: string;
}

export async function listShells(): Promise<{ shells: ShellDisponivel[]; oem: string }> {
  return comoJson<{ shells: ShellDisponivel[]; oem: string }>(await api('/api/shells'));
}
