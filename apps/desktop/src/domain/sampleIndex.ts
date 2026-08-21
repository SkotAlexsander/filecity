import type { IndexedFile, IndexedProject } from './indexing';

// Dados de exemplo agora no formato do INDEXADOR, não no formato da cidade. A diferença
// importa: o caminho `IndexedProject -> buildWorld -> City` é o mesmo que a camada Tauri vai
// percorrer, então ele roda a cada carregamento e não pode apodrecer sem alguém perceber.
//
// Instante fixo: os estados derivam da idade dos arquivos, e usar Date.now() faria a cidade
// mudar de cor sozinha com o passar dos dias, quebrando screenshots de verificação.
export const SAMPLE_NOW = Date.parse('2026-08-20T12:00:00Z');

const DAY = 86_400_000;

function daysAgo(days: number): string {
  return new Date(SAMPLE_NOW - days * DAY).toISOString();
}

function file(
  base: string,
  name: string,
  kb: number,
  days: number,
  extra: Partial<IndexedFile> = {},
): IndexedFile {
  return {
    path: `${base}/${name}`,
    name,
    sizeBytes: Math.round(kb * 1024),
    modifiedAt: daysAgo(days),
    ...extra,
  };
}

/** Preenche o projeto até `count` arquivos. Cidade real não é feita só dos arquivos que a
 *  gente lembra de citar — sem o miolo, a plataforma fica vazia e a escala mente. */
function filler(base: string, count: number, seed: number): IndexedFile[] {
  const out: IndexedFile[] = [];
  let s = seed;
  const rand = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };

  const kinds = ['ts', 'tsx', 'rs', 'py', 'json', 'md', 'css', 'sql'];
  for (let i = 0; i < count; i += 1) {
    const ext = kinds[Math.floor(rand() * kinds.length)];
    // rand()^3 enviesa forte para arquivos pequenos, que é a forma real de um repositório.
    const kb = 0.5 + rand() ** 3 * 260;
    out.push(file(`${base}/src`, `mod_${String(i).padStart(2, '0')}.${ext}`, kb, rand() * 120));
  }
  return out;
}

const ORION = '/home/mirian/projetos/orion';
const NEXUS = '/home/mirian/projetos/nexus';
const QUANTUM = '/home/mirian/projetos/quantum';
const ZENITH = '/home/mirian/projetos/zenith';

export const sampleProjects: IndexedProject[] = [
  {
    id: 'orion',
    name: 'Orion',
    path: ORION,
    dependsOn: ['nexus', 'quantum'],
    files: [
      file(ORION, 'core.ts', 720, 0.4),
      file(ORION, 'indexer.rs', 310, 1.2),
      file(ORION, 'parser', 180, 3, { isSkill: true, vcs: 'synced' }),
      file(ORION, 'schema.sql', 64, 40),
      ...filler(ORION, 22, 1337),
    ],
  },
  {
    id: 'nexus',
    name: 'Nexus',
    path: NEXUS,
    busy: true,
    dependsOn: ['zenith'],
    files: [
      file(NEXUS, 'pipeline.py', 1480, 0.1, { vcs: 'changed' }),
      file(NEXUS, 'transform', 420, 0.5, { isSkill: true, vcs: 'changed' }),
      file(NEXUS, 'queue.go', 210, 2),
      file(NEXUS, 'config.yaml', 12, 0.3, { vcs: 'changed' }),
      ...filler(NEXUS, 18, 90210),
    ],
  },
  {
    id: 'quantum',
    name: 'Quantum',
    path: QUANTUM,
    dependsOn: ['zenith'],
    files: [
      file(QUANTUM, 'solver.cpp', 640, 1),
      file(QUANTUM, 'lattice', 260, 1.5, { isSkill: true }),
      file(QUANTUM, 'bench.rs', 96, 4, { vcs: 'conflict' }),
      ...filler(QUANTUM, 26, 42424),
    ],
  },
  {
    id: 'zenith',
    name: 'Zenith',
    path: ZENITH,
    files: [
      file(ZENITH, 'render.wgsl', 520, 0.8),
      file(ZENITH, 'compositor', 240, 6, { isSkill: true, vcs: 'synced' }),
      file(ZENITH, 'assets.json', 38, 200),
      ...filler(ZENITH, 16, 7777),
    ],
  },
];

/**
 * Índice sintético grande, para medir o custo de renderização com volume realista de disco.
 * Não é dado de demonstração: existe para provar que a fusão de geometria aguenta o que a
 * indexação real vai produzir.
 */
export function makeStressIndex(projectCount: number, filesEach: number): IndexedProject[] {
  return Array.from({ length: projectCount }, (_, i) => {
    const base = `/home/mirian/projetos/carga_${i}`;
    return {
      id: `carga-${i}`,
      name: `carga ${i}`,
      path: base,
      busy: i % 5 === 0,
      dependsOn: i > 0 ? [`carga-${i - 1}`] : [],
      files: filler(base, filesEach, 1000 + i * 977),
    };
  });
}
