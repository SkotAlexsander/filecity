import { isIgnoredPath, isManifest, type ScannedFile } from './scan';

/**
 * Adaptador de disco para o browser, via File System Access API.
 *
 * É a camada mais fina possível de propósito: percorre o handle de diretório e devolve
 * `ScannedFile[]`. Toda a decisão sobre o que é projeto, o que vira prédio e o que é
 * dependência mora em `scan.ts`, que é puro. Quando o Tauri entrar, só este arquivo é
 * substituído — por um que chama o Rust — e nada mais no app muda.
 *
 * A API só existe em navegadores Chromium e exige gesto do usuário. É limitação conhecida e
 * aceitável: este é o protótipo web, e o alvo final é o app empacotado, onde o Rust lê o disco
 * sem seletor nenhum.
 */

/** Teto de arquivos varridos. Uma pasta home inteira pode ter milhões de entradas, e a API
 *  é assíncrona por entrada — sem teto, o usuário fica preso num carregamento sem fim. */
const MAX_FILES = 20_000;
const MAX_DEPTH = 12;
const MANIFEST_LIMIT = 256 * 1024;

export interface ScanResult {
  /** nome da pasta escolhida, para rotular o mundo */
  rootName: string;
  files: ScannedFile[];
  /** true quando a varredura bateu no teto e parou antes de terminar */
  truncated: boolean;
}

export interface ScanProgress {
  filesFound: number;
  currentPath: string;
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

// A tipagem da File System Access API não está no lib.dom desta versão de TS. Declarada aqui
// no mínimo necessário em vez de puxar um pacote de tipos inteiro para três métodos.
interface FileSystemHandleLike {
  kind: 'file' | 'directory';
  name: string;
}
interface FileSystemDirectoryHandleLike extends FileSystemHandleLike {
  kind: 'directory';
  values(): AsyncIterableIterator<FileSystemHandleLike>;
}
interface FileSystemFileHandleLike extends FileSystemHandleLike {
  kind: 'file';
  getFile(): Promise<File>;
}

async function walk(
  handle: FileSystemDirectoryHandleLike,
  prefix: string,
  depth: number,
  out: ScannedFile[],
  onProgress?: (progress: ScanProgress) => void,
): Promise<boolean> {
  if (depth > MAX_DEPTH) return false;

  for await (const entry of handle.values()) {
    if (out.length >= MAX_FILES) return true;

    const path = prefix ? `${prefix}/${entry.name}` : entry.name;

    if (entry.kind === 'directory') {
      // Testa como se fosse um filho: `isIgnoredPath` olha os diretórios do caminho, não a
      // última parte — sem o sufixo, uma pasta chamada `dist` passaria batido.
      if (isIgnoredPath(`${path}/x`)) continue;
      const truncated = await walk(
        entry as FileSystemDirectoryHandleLike,
        path,
        depth + 1,
        out,
        onProgress,
      );
      if (truncated) return true;
      continue;
    }

    if (isIgnoredPath(path)) continue;

    try {
      const file = await (entry as FileSystemFileHandleLike).getFile();
      const scanned: ScannedFile = {
        path,
        sizeBytes: file.size,
        modifiedAt: new Date(file.lastModified).toISOString(),
      };
      // Só manifestos têm o conteúdo lido: é a única fonte de dependência entre projetos, e
      // ler tudo transformaria a indexação numa cópia do disco para a memória.
      if (isManifest(path) && file.size <= MANIFEST_LIMIT) {
        scanned.text = await file.text();
      }
      out.push(scanned);

      // Reporta a cada 200: atualizar a cada arquivo faria o React re-renderizar mais do que
      // o disco é lido, e a varredura ficaria mais lenta por causa do indicador de progresso.
      if (onProgress && out.length % 200 === 0) {
        onProgress({ filesFound: out.length, currentPath: path });
      }
    } catch {
      /* arquivo sem permissão ou removido durante a varredura — ignora e segue */
    }
  }

  return false;
}

/** Abre o seletor de pasta e varre. Devolve null quando o usuário cancela. */
export async function pickAndScanDirectory(
  onProgress?: (progress: ScanProgress) => void,
): Promise<ScanResult | null> {
  if (!supportsDirectoryPicker()) {
    throw new Error('Este navegador não suporta seleção de pasta. Use Chrome ou Edge.');
  }

  const picker = (window as unknown as {
    showDirectoryPicker: (options?: { mode?: string }) => Promise<FileSystemDirectoryHandleLike>;
  }).showDirectoryPicker;

  let handle: FileSystemDirectoryHandleLike;
  try {
    handle = await picker({ mode: 'read' });
  } catch {
    // AbortError quando o usuário fecha o seletor. Cancelar não é erro.
    return null;
  }

  const files: ScannedFile[] = [];
  const truncated = await walk(handle, '', 0, files, onProgress);

  return { rootName: handle.name, files, truncated };
}
