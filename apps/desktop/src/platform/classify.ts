import type { IndexedFile, IndexedProject } from '../domain/indexing';
import { isIgnoredPath, type ScannedFile } from './scan';

/**
 * CLASSIFICAÇÃO DE DISCO INTEIRO.
 *
 * `scan.ts` resolve o caso fácil: uma pasta de projetos, onde cada subpasta do topo é um
 * projeto. Um disco inteiro não é assim. É uma árvore de 10 a 15 níveis onde a maior parte
 * (`C:\Windows`, `C:\Program Files`) não é projeto nenhum, e onde "primeira subpasta = cidade"
 * produziria quatro cidades gigantes e indistinguíveis.
 *
 * A regra aqui é o CORTE DE CIDADE: desce a árvore até achar uma pasta que seja uma unidade
 * legível, por um de três critérios, nesta ordem:
 *
 *   1. tem marcador de projeto (.git, package.json, Cargo.toml, ...) — é uma unidade humana,
 *      independente do tamanho. Um monorepo de 50 mil arquivos continua sendo UM projeto.
 *   2. a subárvore inteira cabe no teto de legibilidade — vira cidade e para de descer.
 *   3. atingiu a profundidade máxima — vira cidade agregada, para não descer para sempre.
 *
 * O critério 1 antes do 2 é o que faz a diferença entre um mapa útil e uma partição arbitrária:
 * sem ele, um projeto grande seria fatiado em dezenas de cidades pelos seus próprios subdiretórios.
 */

/** Subárvore que cabe nisto vira uma cidade só. Acima disso, desce mais um nível.
 *  Calibrado contra árvore de sistema real: valores baixos fatiam o disco em milhares de
 *  cidades minúsculas que não cabem em teto nenhum e acabam todas no RESTANTE. */
const MAX_CITY_FILES = 3000;

/** Fundo o bastante para alcançar projetos reais, raso o bastante para não achatar o disco. */
const MAX_DEPTH = 5;

/** Teto de prédios por cidade. Acima disso, subpastas viram prédios agregados. */
const MAX_BUILDINGS = 400;

/** Teto de cidades por território. O excedente vira uma cidade agregada única, em vez de
 *  desaparecer — sumir seria mentir sobre o que existe no disco (Lei I). */
const MAX_CITIES = 80;

/** Arquivos cuja presença marca uma pasta como unidade de trabalho. */
const PROJECT_MARKERS = new Set([
  '.git', 'package.json', 'Cargo.toml', 'pyproject.toml', 'go.mod', 'pom.xml',
  'build.gradle', 'Gemfile', 'composer.json', 'requirements.txt', 'Makefile',
  'CMakeLists.txt', '.obsidian', '.project', 'index.html', 'tsconfig.json',
]);

const MARKER_EXTENSIONS = new Set(['sln', 'csproj', 'xcodeproj', 'rproj']);

export interface Territory {
  /** raiz do volume, normalizada: 'C:', 'D:' */
  id: string;
  label: string;
  kind: 'fixed' | 'removable' | 'network' | 'unknown';
  totalBytes: number;
  freeBytes: number;
  /** ids das cidades que moram neste território */
  cityIds: string[];
  fileCount: number;
}

interface DirNode {
  path: string;
  depth: number;
  files: ScannedFile[];
  dirs: Map<string, DirNode>;
  /** contagem e bytes de toda a subárvore, preenchidos no fechamento */
  totalFiles: number;
  totalBytes: number;
  hasMarker: boolean;
}

function newDir(path: string, depth: number): DirNode {
  return {
    path, depth,
    files: [], dirs: new Map(),
    totalFiles: 0, totalBytes: 0, hasMarker: false,
  };
}

function isMarker(name: string): boolean {
  if (PROJECT_MARKERS.has(name)) return true;
  const dot = name.lastIndexOf('.');
  return dot > 0 && MARKER_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/**
 * Insere UM arquivo na árvore, mantendo os totais em dia no caminho.
 *
 * A versão anterior montava a árvore inteira e depois fazia uma passada recursiva (`close`)
 * para somar totais. Isso obrigava a refazer TUDO a cada lote da varredura — 322 lotes no
 * `C:`, cada um reclassificando os 826 mil arquivos acumulados. Medido: 1.149 ms por
 * reconstrução, com a interface parada.
 *
 * Somando na descida, o custo passa a ser O(profundidade) por arquivo e a árvore sobrevive
 * entre lotes. `close` deixou de existir: o total de um nó já está certo o tempo todo.
 */
function inserir(root: DirNode, file: ScannedFile): void {
  if (isIgnoredPath(file.path)) return;

  const parts = file.path.split('/');
  const name = parts.pop();
  if (!name) return;

  let node = root;
  root.totalFiles += 1;
  root.totalBytes += file.sizeBytes;

  for (let i = 0; i < parts.length; i += 1) {
    const segment = parts[i];
    let child = node.dirs.get(segment);
    if (!child) {
      child = newDir(node.path ? `${node.path}/${segment}` : segment, node.depth + 1);
      node.dirs.set(segment, child);
    }
    node = child;
    node.totalFiles += 1;
    node.totalBytes += file.sizeBytes;
  }

  node.files.push(file);
  // Marcador só conta na PASTA onde está: um `package.json` numa subpasta não faz da pasta-mãe
  // a raiz do projeto.
  if (isMarker(name)) node.hasMarker = true;
}

/** Monta a árvore de uma vez. Continua existindo para quem classifica uma lista fechada. */
function buildTree(files: ScannedFile[]): DirNode {
  const root = newDir('', 0);
  for (const file of files) inserir(root, file);
  return root;
}

/** Aplica o corte de cidade. Devolve os nós escolhidos, mais os arquivos soltos que ficaram
 *  em pastas por onde a descida passou sem parar. */
function cutCities(root: DirNode): Array<{ node: DirNode; looseOnly: boolean }> {
  const cities: Array<{ node: DirNode; looseOnly: boolean }> = [];

  function visit(node: DirNode) {
    const isCity =
      node.depth > 0 &&
      (node.hasMarker ||
        node.totalFiles <= MAX_CITY_FILES ||
        node.depth >= MAX_DEPTH ||
        // Folha: não há subpasta para descer. Sem esta cláusula, uma pasta grande e plana
        // (/usr/bin, com 800 arquivos e nenhuma subpasta) falhava no teto, tentava descer,
        // não achava filho, e caía na regra de arquivos soltos — aparecendo como
        // "BIN (SOLTOS)" no topo do mapa, que é ruído puro.
        node.dirs.size === 0);

    if (isCity) {
      if (node.totalFiles > 0) cities.push({ node, looseOnly: false });
      return;
    }

    // Vai descer. Os arquivos soltos AQUI precisam de casa: viram uma cidade própria em vez de
    // serem herdados por um filho, o que os colocaria dentro de um projeto ao qual não pertencem.
    if (node.files.length > 0) cities.push({ node, looseOnly: true });
    for (const child of node.dirs.values()) visit(child);
  }

  visit(root);
  return cities;
}

/** Peso para ordenar o que sobrevive aos tetos: bytes ponderados pela contagem. Uma pasta com
 *  muitos arquivos pequenos importa tanto quanto uma com poucos gigantes. */
function weightOf(node: DirNode): number {
  return Math.log2(1 + node.totalBytes / 1024) + Math.log2(1 + node.totalFiles) * 4;
}

function toIndexedFile(file: ScannedFile, territoryId: string): IndexedFile {
  const name = file.path.slice(file.path.lastIndexOf('/') + 1);
  // Caminho ABSOLUTO (prefixado pelo volume), não relativo.
  //
  // Antes o prédio guardava o caminho relativo à raiz do volume enquanto a cidade guardava o
  // absoluto. A inconsistência não dava erro em lugar nenhum — só tornava impossível abrir,
  // revelar ou editar um arquivo, porque `Users/x/a.ts` não identifica arquivo nenhum para o
  // sistema operacional. Era o motivo silencioso de `revealInExplorer` existir no backend e
  // nunca ter sido ligado no HUD.
  return {
    path: absolutePath(territoryId, file.path),
    name,
    sizeBytes: file.sizeBytes,
    modifiedAt: file.modifiedAt,
  };
}

/** Junta volume e caminho relativo sem gerar barra dupla. */
function absolutePath(territoryId: string, relative: string): string {
  if (!territoryId) return relative;
  return relative ? `${territoryId}/${relative}` : territoryId;
}

/**
 * Prédios de uma cidade. Quando cabe, um prédio por arquivo. Quando não cabe, as subpastas
 * viram prédios agregados — um prédio "pasta" com a altura do total e o nome da pasta.
 *
 * Agregar em vez de truncar é o ponto: uma cidade que mostra 400 de 90 mil arquivos e esconde
 * o resto mente sobre a forma do projeto. Agregada, ela continua dizendo a verdade sobre onde
 * está o peso, só que num nível acima.
 */
function buildingsFor(node: DirNode, looseOnly: boolean, territoryId: string): IndexedFile[] {
  const direct = node.files;
  const convert = (file: ScannedFile) => toIndexedFile(file, territoryId);

  if (looseOnly) return direct.slice(0, MAX_BUILDINGS).map(convert);
  if (node.totalFiles <= MAX_BUILDINGS) {
    const all: ScannedFile[] = [];
    (function collect(n: DirNode) {
      all.push(...n.files);
      for (const child of n.dirs.values()) collect(child);
    })(node);
    return all.map(convert);
  }

  const folders = [...node.dirs.values()]
    .sort((a, b) => weightOf(b) - weightOf(a))
    .slice(0, MAX_BUILDINGS - Math.min(direct.length, 40));

  const aggregated: IndexedFile[] = folders.map((folder) => ({
    path: absolutePath(territoryId, folder.path),
    name: `${folder.path.slice(folder.path.lastIndexOf('/') + 1)}/`,
    sizeBytes: folder.totalBytes,
    modifiedAt: new Date(
      Math.max(...folder.files.map((f) => Date.parse(f.modifiedAt) || 0), 0),
    ).toISOString(),
    isFolder: true,
    containedFiles: folder.totalFiles,
  }));

  return [...aggregated, ...direct.slice(0, 40).map(convert)];
}

export interface ClassifyOptions {
  /** identificador do volume: 'C:', 'D:' */
  territoryId: string;
  now: number;
}

export interface ClassifyResult {
  projects: IndexedProject[];
  /** contagem real de arquivos do território, incluindo o que não virou prédio */
  fileCount: number;
  /** cidades que não couberam no teto e foram agregadas */
  aggregatedCities: number;
}

/**
 * Classificador que sobrevive entre lotes.
 *
 * A varredura chega em pedaços; a árvore fica viva aqui e só recebe o incremento. Quem quiser
 * o mundo do momento chama `resultado()`, que faz o corte de cidade sobre a árvore já pronta.
 *
 * O que ficou mais barato e o que não:
 * - inserir um lote: O(arquivos do lote × profundidade), antes era O(todos os arquivos)
 * - `resultado()`: O(nós da árvore) — diretórios, não arquivos. Duas ordens de grandeza menos.
 */
export class VolumeIncremental {
  private raiz = newDir('', 0);
  private territoryId: string;

  // Campo explícito em vez de propriedade de parâmetro: o projeto compila com
  // `erasableSyntaxOnly`, que proíbe sintaxe de TypeScript sem equivalente em JavaScript.
  constructor(territoryId: string) {
    this.territoryId = territoryId;
  }

  adicionar(files: ScannedFile[]): void {
    for (const file of files) inserir(this.raiz, file);
  }

  get totalArquivos(): number {
    return this.raiz.totalFiles;
  }

  resultado(now: number): ClassifyResult {
    return cortarEMontar(this.raiz, this.territoryId, now);
  }
}

export function classifyVolume(
  files: ScannedFile[],
  { territoryId, now }: ClassifyOptions,
): ClassifyResult {
  return cortarEMontar(buildTree(files), territoryId, now);
}

function cortarEMontar(root: DirNode, territoryId: string, now: number): ClassifyResult {
  const cut = cutCities(root);

  const ranked = [...cut].sort((a, b) => weightOf(b.node) - weightOf(a.node));
  const kept = ranked.slice(0, MAX_CITIES);
  const overflow = ranked.slice(MAX_CITIES);

  const projects: IndexedProject[] = kept.map(({ node, looseOnly }) => {
    const buildings = buildingsFor(node, looseOnly, territoryId);
    const name = node.path.slice(node.path.lastIndexOf('/') + 1) || territoryId;
    return {
      id: `${territoryId}/${node.path}${looseOnly ? '#soltos' : ''}`,
      name: looseOnly ? `${name} (soltos)` : name,
      path: `${territoryId}/${node.path}`,
      files: buildings,
      totalFiles: looseOnly ? node.files.length : node.totalFiles,
      territoryId,
    };
  });

  // O excedente vira UMA cidade, com cada cidade descartada virando um prédio agregado. O
  // usuário vê que existe mais disco ali, e onde ele está, mesmo sem cada pasta ter plataforma.
  if (overflow.length > 0) {
    const files = overflow.slice(0, MAX_BUILDINGS).map(({ node }) => ({
      path: absolutePath(territoryId, node.path),
      name: `${node.path.slice(node.path.lastIndexOf('/') + 1)}/`,
      sizeBytes: node.totalBytes,
      modifiedAt: new Date(now).toISOString(),
      isFolder: true,
      containedFiles: node.totalFiles,
    }));
    projects.push({
      id: `${territoryId}/#restante`,
      name: 'RESTANTE',
      path: territoryId,
      files,
      totalFiles: overflow.reduce((sum, o) => sum + o.node.totalFiles, 0),
      territoryId,
    });
  }

  return {
    projects,
    fileCount: root.totalFiles,
    aggregatedCities: overflow.length,
  };
}
