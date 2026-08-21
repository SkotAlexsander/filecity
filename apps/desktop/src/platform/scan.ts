import type { IndexedFile, IndexedProject } from '../domain/indexing';

/**
 * Dobra uma listagem crua de arquivos em projetos indexados.
 *
 * Puro de propósito: não toca em disco, não conhece Tauri nem File System Access API. Recebe
 * arquivos já coletados e devolve o contrato que `buildWorld` consome. Isso é o que permite a
 * MESMA regra de agrupamento rodar sob o seletor de pasta do browser hoje, sob Tauri amanhã, e
 * sob um harness em Node no teste — sem nenhum mock. Quem lê o disco é o adaptador; aqui só
 * existe a decisão de o que é um projeto e o que é um prédio.
 */

export interface ScannedFile {
  /** caminho relativo à raiz escolhida, com '/' como separador */
  path: string;
  sizeBytes: number;
  /** ISO 8601 */
  modifiedAt: string;
  /** conteúdo, presente só para manifestos pequenos (ver `isManifest`) */
  text?: string;
}

export interface FoldOptions {
  /**
   * Teto de prédios por cidade.
   *
   * Existe porque a legibilidade quebra antes do desempenho: mesmo com a geometria fundida
   * aguentando milhares de caixas, uma plataforma com 4 mil prédios vira uma mancha sólida
   * onde nenhum arquivo é distinguível. Acima do teto sobrevivem os mais pesados — que é o que
   * o usuário procuraria de qualquer forma.
   */
  maxFilesPerProject?: number;
  /** instante de referência para o critério de recência; injetado para ser determinístico */
  now: number;
}

const DEFAULT_MAX_FILES = 400;
const DAY = 86_400_000;

/**
 * Diretórios que nunca viram prédio.
 *
 * Não é otimização: é correção semântica. `node_modules` costuma conter mais arquivos que todo
 * o resto do disco somado, e nada ali é trabalho do usuário. Incluí-lo faria toda cidade ter a
 * mesma forma — um monólito de dependências com o projeto real escondido num canto.
 */
const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'target',
  '.next', '.nuxt', '.cache', '.turbo', '.parcel-cache', '__pycache__',
  '.venv', 'venv', 'env', 'vendor', '.idea', '.vscode', 'coverage',
  '.pytest_cache', '.mypy_cache', '.gradle', 'Pods', 'DerivedData',
]);

const IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db', '.gitkeep']);

export function isIgnoredPath(path: string): boolean {
  const parts = path.split('/');
  const name = parts[parts.length - 1];
  if (IGNORED_FILES.has(name)) return true;
  return parts.slice(0, -1).some((part) => IGNORED_DIRS.has(part));
}

/** Manifestos cujo conteúdo o adaptador deve ler: são a única fonte honesta de dependência
 *  entre projetos sem precisar analisar código. */
export function isManifest(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name === 'package.json' || name === 'Cargo.toml' || name === 'pyproject.toml';
}

function isSkillPath(path: string): boolean {
  const lower = path.toLowerCase();
  return (
    lower.endsWith('.skill.md') ||
    lower.includes('/skills/') ||
    lower.startsWith('skills/') ||
    lower.includes('/.claude/skills/')
  );
}

/** Peso = tamanho ponderado pela recência. Critério de quem sobrevive ao teto: um arquivo
 *  enorme e intocado há dois anos importa menos que um médio mexido ontem. */
function weightOf(file: ScannedFile, now: number): number {
  const kb = Math.max(file.sizeBytes, 1) / 1024;
  const age = now - Date.parse(file.modifiedAt);
  const recency = Number.isNaN(age) ? 0.2 : Math.exp(-Math.max(0, age) / (30 * DAY));
  return Math.log2(1 + kb) * (0.4 + recency);
}

/** Nomes de dependência declarados num manifesto. Best-effort: manifesto malformado devolve
 *  lista vazia em vez de derrubar a indexação inteira por causa de uma vírgula sobrando. */
function declaredDependencies(file: ScannedFile): string[] {
  if (!file.text) return [];
  const name = file.path.slice(file.path.lastIndexOf('/') + 1);

  if (name === 'package.json') {
    try {
      const json = JSON.parse(file.text) as Record<string, unknown>;
      const groups = ['dependencies', 'devDependencies', 'peerDependencies'];
      return groups.flatMap((key) => {
        const group = json[key];
        return group && typeof group === 'object' ? Object.keys(group) : [];
      });
    } catch {
      return [];
    }
  }

  // TOML sem parser: pega só as chaves sob [dependencies]. Trazer um parser de TOML inteiro
  // para ler nomes de seção seria peso morto no bundle.
  const lines = file.text.split('\n');
  const names: string[] = [];
  let inDeps = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      inDeps = /^\[(.*\.)?(dependencies|dev-dependencies)\]$/.test(line);
      continue;
    }
    if (!inDeps || !line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq > 0) names.push(line.slice(0, eq).trim().replace(/^["']|["']$/g, ''));
  }
  return names;
}

/** `@escopo/nome` → `nome`. Um projeto local raramente se chama pelo escopo publicado. */
function bareName(dependency: string): string {
  const slash = dependency.lastIndexOf('/');
  return slash === -1 ? dependency : dependency.slice(slash + 1);
}

export function foldIntoProjects(files: ScannedFile[], options: FoldOptions): IndexedProject[] {
  const { now, maxFilesPerProject = DEFAULT_MAX_FILES } = options;

  const buckets = new Map<string, ScannedFile[]>();
  for (const file of files) {
    if (isIgnoredPath(file.path)) continue;
    const slash = file.path.indexOf('/');
    // Arquivo solto na raiz não pertence a projeto nenhum. Vira uma cidade própria em vez de
    // sumir: some seria mentir sobre o que existe no disco (Lei I).
    const projectId = slash === -1 ? '(raiz)' : file.path.slice(0, slash);
    const bucket = buckets.get(projectId);
    if (bucket) bucket.push(file);
    else buckets.set(projectId, [file]);
  }

  // Nomes conhecidos, para casar dependência declarada com projeto que existe de fato aqui.
  const localNames = new Map<string, string>();
  for (const id of buckets.keys()) localNames.set(id.toLowerCase(), id);

  const projects: IndexedProject[] = [];

  for (const [projectId, bucket] of buckets) {
    const ranked = [...bucket].sort(
      (a, b) => weightOf(b, now) - weightOf(a, now) || a.path.localeCompare(b.path),
    );
    const kept = ranked.slice(0, maxFilesPerProject);

    const dependsOn = new Set<string>();
    for (const file of bucket) {
      if (!isManifest(file.path)) continue;
      for (const dependency of declaredDependencies(file)) {
        const match = localNames.get(bareName(dependency).toLowerCase());
        if (match && match !== projectId) dependsOn.add(match);
      }
    }

    const indexed: IndexedFile[] = kept.map((file) => ({
      path: file.path,
      name: file.path.slice(file.path.lastIndexOf('/') + 1),
      sizeBytes: file.sizeBytes,
      modifiedAt: file.modifiedAt,
      isSkill: isSkillPath(file.path) || undefined,
    }));

    projects.push({
      id: projectId,
      name: projectId,
      path: projectId,
      files: indexed,
      // Contagem real, para o HUD não afirmar que o projeto tem só o que coube na tela.
      totalFiles: bucket.length,
      dependsOn: dependsOn.size > 0 ? [...dependsOn] : undefined,
    });
  }

  projects.sort((a, b) => a.id.localeCompare(b.id));
  return projects;
}
