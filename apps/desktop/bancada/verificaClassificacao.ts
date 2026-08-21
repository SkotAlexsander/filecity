import { readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { classifyVolume } from '../src/platform/classify.ts';
import { isIgnoredPath } from '../src/platform/scan.ts';
import { buildWorld } from '../src/domain/indexing.ts';

/**
 * Verifica o CORTE DE CIDADE contra uma árvore de sistema real.
 *
 * Dados inventados não servem aqui: a regra existe justamente para sobreviver a árvores que
 * ninguém desenhou — pastas de sistema com dezenas de milhares de arquivos, aninhamento
 * irregular, projetos escondidos a seis níveis. Só uma árvore de verdade exercita isso.
 *
 * node /tmp/classifica.mjs <caminho> [profundidade-max-de-varredura]
 */

async function walk(root, current, out, budget) {
  let entries;
  try {
    entries = await readdir(current, { withFileTypes: true });
  } catch {
    return; // pasta sem permissão: no Windows isso é comum e não pode derrubar a varredura
  }

  for (const entry of entries) {
    if (out.length >= budget) return;
    const full = join(current, entry.name);
    const rel = relative(root, full).split(sep).join('/');

    if (entry.isDirectory()) {
      if (isIgnoredPath(`${rel}/x`)) continue;
      await walk(root, full, out, budget);
      continue;
    }
    if (!entry.isFile()) continue;

    try {
      const info = await stat(full);
      out.push({ path: rel, sizeBytes: info.size, modifiedAt: new Date(info.mtimeMs).toISOString() });
    } catch { /* sumiu entre listar e ler */ }
  }
}

const root = process.argv[2];
const budget = Number(process.argv[3] ?? 120_000);
if (!root) { console.error('uso: classifica <caminho> [teto]'); process.exit(1); }

const files = [];
const t0 = Date.now();
await walk(root, root, files, budget);
const t1 = Date.now();

const now = Date.now();
const result = classifyVolume(files, { territoryId: 'C:', now });
const t2 = Date.now();
const world = buildWorld(result.projects, now);
const t3 = Date.now();

console.log(`raiz: ${root}`);
console.log(`arquivos: ${files.length.toLocaleString('pt-BR')}  varredura ${t1 - t0}ms`);
console.log(`classificação ${t2 - t1}ms   mundo ${t3 - t2}ms`);
console.log(`cidades: ${world.cities.length}   agregadas no RESTANTE: ${result.aggregatedCities}\n`);

const sorted = [...world.cities].sort((a, b) => b.fileCount - a.fileCount);
for (const city of sorted.slice(0, 18)) {
  const folders = city.nodes.filter((n) => n.kind === 'folder').length;
  const shape = folders > 0 ? `${folders} agregados` : `${city.nodes.length} arquivos`;
  console.log(
    `${city.name.slice(0, 26).padEnd(27)} ${String(city.fileCount).padStart(7)} arq  ` +
    `${String(city.nodes.length).padStart(4)} prédios (${shape})  raio ${city.radius.toFixed(1)}`,
  );
}

// Invariantes que precisam valer para QUALQUER disco.
const problems = [];
const seen = new Map();
let coveredFiles = 0;

for (const city of world.cities) {
  coveredFiles += city.fileCount;

  const key = city.position.join(',');
  if (seen.has(key)) problems.push(`${city.name} colide com ${seen.get(key)}`);
  seen.set(key, city.name);

  if (city.nodes.length === 0) problems.push(`${city.name}: cidade sem prédios`);
  if (city.nodes.length > 401) problems.push(`${city.name}: ${city.nodes.length} prédios acima do teto`);

  for (const node of city.nodes) {
    if (!Number.isFinite(node.height) || node.height <= 0) {
      problems.push(`${city.name}/${node.name}: altura ${node.height}`);
    }
    if (node.kind === 'folder' && !node.containedFiles) {
      problems.push(`${city.name}/${node.name}: agregado sem contagem`);
    }
  }
}

// Cobertura: a soma das cidades tem que bater com o disco varrido. Uma regra de corte que
// perde arquivos pelo caminho estaria escondendo disco do usuário sem avisar (Lei I).
const ignored = files.filter((f) => isIgnoredPath(f.path)).length;
const expected = files.length - ignored;
if (coveredFiles !== expected) {
  problems.push(`cobertura: ${coveredFiles.toLocaleString('pt-BR')} contados vs ${expected.toLocaleString('pt-BR')} esperados (diferença ${expected - coveredFiles})`);
}

// Determinismo.
const a = JSON.stringify(buildWorld(classifyVolume(files, { territoryId: 'C:', now: 1 }).projects, 1));
const b = JSON.stringify(buildWorld(classifyVolume(files, { territoryId: 'C:', now: 1 }).projects, 1));
if (a !== b) problems.push('classificação NÃO é determinística');

console.log(`\ncobertura: ${coveredFiles.toLocaleString('pt-BR')} de ${expected.toLocaleString('pt-BR')} arquivos indexáveis`);
console.log(`invariantes: ${problems.length === 0 ? 'todas ok' : `${problems.length} problema(s)`}`);
for (const p of problems.slice(0, 10)) console.log(`  - ${p}`);
