import type { City, CityNode, EntityState, ProjectStatus } from './city';
import { classificar, classificarCidade } from './classes';
import {
  deriveLinks,
  deriveNeighborhoods,
  layoutCities,
  layoutTerritories,
  type TerritoryBounds,
} from './layout';
import type { CityLink } from './city';

/**
 * CONTRATO DO INDEXADOR.
 *
 * Estes tipos são o que a camada Tauri/Rust (doc 06) precisa entregar — nada além disso. Tudo
 * que a cidade mostra é derivado aqui, no TypeScript, e não do outro lado: assim regra de
 * apresentação (altura, cor, layout) pode mudar sem recompilar o binário nativo, e o indexador
 * fica com uma responsabilidade só, que é ler o disco rápido e sem opinião.
 */
export interface IndexedFile {
  path: string;
  name: string;
  sizeBytes: number;
  /** ISO 8601 */
  modifiedAt: string;
  /** skill = unidade de capacidade reutilizável; o resto é arquivo comum */
  isSkill?: boolean;
  /** prédio agregado: representa uma subpasta inteira, não um arquivo (ver classify.ts) */
  isFolder?: boolean;
  /** quantos arquivos o prédio agregado resume */
  containedFiles?: number;
  /** sinais do VCS, quando houver repositório */
  vcs?: 'clean' | 'changed' | 'conflict' | 'synced';
}

export interface IndexedProject {
  id: string;
  name: string;
  path: string;
  files: IndexedFile[];
  /** total real de arquivos, quando `files` foi truncado pelo teto de legibilidade */
  totalFiles?: number;
  /** ids de outros projetos dos quais este depende */
  dependsOn?: string[];
  /** true quando há trabalho acontecendo agora (build, sync, watcher ativo) */
  busy?: boolean;
  /** volume onde o projeto mora ('C:', 'D:'). Ausente = mundo de exemplo, sem territórios. */
  territoryId?: string;
}

const DAY = 86_400_000;

/** Hash estável de string. Substitui `Math.random` em tudo que precisa parecer variado mas
 *  não pode mudar entre execuções — mesmo path, mesmo resultado, sempre. */
function hash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/**
 * Altura do prédio a partir do tamanho do arquivo, em escala logarítmica.
 *
 * Linear seria inútil: um vídeo de 2 GB ao lado de um `.ts` de 4 KB tornaria o `.ts` invisível
 * e o vídeo uma agulha atravessando a tela. Log comprime seis ordens de grandeza numa faixa
 * que o olho compara — que é o que a Lei IV pede (altura = peso, e peso tem que ser legível).
 */
function heightFromSize(sizeBytes: number): number {
  const kb = Math.max(sizeBytes, 1) / 1024;
  return Math.min(12, 0.9 + Math.log2(1 + kb) * 0.72);
}

function stateFromFile(file: IndexedFile, now: number): EntityState {
  if (file.vcs === 'conflict') return 'CONFLICT';
  if (file.vcs === 'changed') return 'CHANGED';
  if (file.vcs === 'synced') return 'SYNCED';

  const age = now - Date.parse(file.modifiedAt);
  if (Number.isNaN(age)) return 'CALM';
  if (age < 2 * DAY) return 'ACTIVE';
  if (age > 180 * DAY) return 'ARCHIVED';
  return 'CALM';
}

/** Atividade 0..1 decaindo com a idade. Alimenta a densidade de janelas acesas. */
function activityFromAge(file: IndexedFile, now: number): number {
  const age = now - Date.parse(file.modifiedAt);
  if (Number.isNaN(age)) return 0.1;
  return Math.max(0.05, Math.min(1, 1 - age / (60 * DAY)));
}

function statusFromProject(project: IndexedProject, states: EntityState[]): ProjectStatus {
  if (project.busy) return 'EM ANDAMENTO';
  // Conflito NÃO conta como trabalho em andamento. São coisas diferentes: "em andamento" é
  // fluxo saudável, conflito é problema parado. Tratá-los igual pintava o projeto inteiro de
  // âmbar por causa de um arquivo, escondendo justamente o arquivo que precisa de atenção —
  // que já aparece em vermelho dentro da cidade, que é a granularidade certa (Lei X).
  if (states.some((s) => s === 'CHANGED')) return 'EM ANDAMENTO';
  if (states.some((s) => s === 'ACTIVE')) return 'ATIVO';
  if (states.length > 0 && states.every((s) => s === 'ARCHIVED')) return 'ARQUIVADO';
  return 'OCIOSO';
}

/** Raio da plataforma pela contagem de prédios. Raiz quadrada porque a área é que precisa
 *  crescer com a contagem — usar a contagem direto faria projetos grandes virarem continentes. */
function radiusFromCount(count: number): number {
  return Math.max(4.5, Math.min(16, Math.sqrt(Math.max(count, 1)) * 1.45));
}

function placeNodes(project: IndexedProject, radius: number, now: number): CityNode[] {
  /**
   * Ordem dos prédios dentro da cidade: PRIMEIRO por classe, depois por caminho.
   *
   * Antes era só caminho — alfabético puro —, o que espalhava `node_modules` no meio do código
   * e enterrava o `package.json` no fim. Agrupar por classe faz a planta da cidade ter a mesma
   * leitura da lista: o bairro de trabalho de um lado, o entulho reconstruível do outro. E como
   * o critério é determinístico, a memória espacial continua valendo (Leis VII/VIII).
   */
  const files = [...project.files]
    .map((file) => ({
      file,
      cls: classificar(file.path, file.isFolder ? 'folder' : 'file'),
    }))
    .sort((a, b) => b.cls.nivel - a.cls.nivel || a.file.path.localeCompare(b.file.path));

  const cells = Math.max(1, Math.ceil(Math.sqrt(files.length)));
  const step = (radius * 1.5) / cells;

  return files.map(({ file, cls }, i) => {
    const jitter = hash(file.path);
    const jitter2 = hash(`${file.path}#2`);
    const gx = i % cells;
    const gz = Math.floor(i / cells);

    return {
      id: `${project.id}:${file.path}`,
      name: file.name,
      kind: file.isFolder ? 'folder' : file.isSkill ? 'skill' : 'file',
      sourcePath: file.path,
      offset: [
        (gx - (cells - 1) / 2) * step + (jitter - 0.5) * step * 0.3,
        (gz - (cells - 1) / 2) * step + (jitter2 - 0.5) * step * 0.3,
      ],
      footprint: 0.5 + jitter * 0.6,
      height: heightFromSize(file.sizeBytes),
      state: stateFromFile(file, now),
      activity: activityFromAge(file, now),
      modifiedAt: file.modifiedAt,
      containedFiles: file.containedFiles,
      classe: cls.classe,
    };
  });
}

/**
 * Converte a saída do indexador no mundo renderizável.
 *
 * `now` é injetado em vez de lido de Date.now() para que a derivação seja pura: o mesmo índice
 * com o mesmo instante produz sempre a mesma cidade, o que torna isto testável e o layout
 * reproduzível entre sessões.
 */
export function buildWorld(
  projects: IndexedProject[],
  now: number = Date.now(),
): { cities: City[]; links: CityLink[]; bounds: TerritoryBounds[] } {
  const cities: City[] = projects.map((project) => {
    const radius = radiusFromCount(project.files.length);
    const nodes = placeNodes(project, radius, now);
    const states = nodes.map((n) => n.state);
    const status = statusFromProject(project, states);

    // Vazão é uma proxy de atividade agregada, não medição de I/O. Quando o watcher real
    // entrar, isto vira bytes/s de verdade e este cálculo sai inteiro.
    const dataRate = Math.round(
      nodes.reduce((sum, n) => sum + n.activity, 0) * 24 + nodes.length * 2,
    );

    /**
     * Assinatura da forma. Dobra sobre o que a geometria realmente consome — posição, pegada
     * e altura de cada prédio. Nome, data e estado ficam de fora de propósito: mudar o estado
     * de um arquivo repinta, não remodela, e incluí-los invalidaria a geometria à toa.
     *
     * Aritmética inteira em vez de montar uma string: com 400 prédios × 179 cidades, uma
     * concatenação por lote geraria dezenas de milhares de strings a cada segundo.
     */
    let shape = nodes.length;
    for (const n of nodes) {
      shape = Math.imul(shape ^ Math.round(n.height * 64), 16777619);
      shape = Math.imul(shape ^ Math.round(n.footprint * 64), 16777619);
      shape = Math.imul(shape ^ Math.round(n.offset[0] * 32), 16777619);
      shape = Math.imul(shape ^ Math.round(n.offset[1] * 32), 16777619);
    }

    // Data e tamanho da cidade, calculados UMA vez aqui. Derivar isso na hora de desenhar
    // custaria varrer 400 nós × 80 cidades a cada render da tela de projetos.
    let maisRecente = 0;
    let bytes = 0;
    for (const file of project.files) {
      const t = Date.parse(file.modifiedAt);
      if (!Number.isNaN(t) && t > maisRecente) maisRecente = t;
      bytes += file.sizeBytes;
    }

    // Classe da cidade: o caminho manda, o conteúdo desempata. Os nomes vão com "/" no fim
    // quando são pasta, que é como `classificarCidade` distingue os dois.
    const cls = classificarCidade(
      project.path,
      project.files.map((f) => (f.isFolder ? `${f.name.replace(/\/$/, '')}/` : f.name)),
    );

    return {
      id: project.id,
      name: project.name.toUpperCase(),
      status,
      sourcePath: project.path,
      position: [0, 0],
      radius,
      accent: status === 'EM ANDAMENTO' ? 'amber' : 'cyan',
      classe: cls.classe,
      nivel: cls.nivel,
      protegido: cls.protegido,
      motivoClasse: cls.motivo,
      // A classe entra na assinatura: ela pinta as arestas por vértice, e mudá-la exige
      // reconstruir a geometria mesmo com os prédios idênticos.
      shape: `${shape >>> 0}:${cls.classe}`,
      // Contagem real, não a truncada: o painel não pode afirmar que o projeto tem só o
      // que coube na plataforma.
      fileCount: project.totalFiles ?? project.files.length,
      territoryId: project.territoryId,
      dataRate,
      modifiedAt: maisRecente ? new Date(maisRecente).toISOString() : undefined,
      approxBytes: bytes,
      nodes,
    };
  });

  const busy = new Set(projects.filter((p) => p.busy).map((p) => p.id));
  const dependencies = projects.flatMap((project) =>
    (project.dependsOn ?? []).map((to) => ({
      from: project.id,
      to,
      // Basta uma ponta em trabalho para a rota ter tráfego: dependência é mão dupla na
      // prática — quem depende lê, quem é dependido publica, e os dois movem bytes.
      active: busy.has(project.id) || busy.has(to),
    })),
  );

  // Com territórios declarados, o layout é aninhado (cidades dentro do volume, volumes no
  // mundo). Sem eles — mundo de exemplo — cai no comportamento antigo de espiral única.
  const hasTerritories = cities.some((c) => c.territoryId);
  const laid = hasTerritories
    ? layoutTerritories(cities)
    : { cities: layoutCities(cities), bounds: [] as TerritoryBounds[] };

  const declaradas = deriveLinks(laid.cities, dependencies);

  // Vizinhança só preenche o que a declaração não cobre: um par que já tem dependência
  // declarada não ganha uma segunda linha por morar na mesma pasta — seriam dois trilhos no
  // mesmo lugar, e o mais fraco apagaria a leitura do mais forte.
  const jaLigados = new Set(declaradas.map((l) => [l.from, l.to].sort().join('::')));
  const vizinhas = deriveNeighborhoods(laid.cities).filter(
    (l) => !jaLigados.has([l.from, l.to].sort().join('::')),
  );

  return { cities: laid.cities, links: [...declaradas, ...vizinhas], bounds: laid.bounds };
}
