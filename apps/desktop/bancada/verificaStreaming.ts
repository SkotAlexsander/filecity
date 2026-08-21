import { readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { absorb, newIngest, rebuild, registerVolume, shouldRebuild } from '../src/platform/ingest.ts';
import { isIgnoredPath } from '../src/platform/scan.ts';

/**
 * Simula a varredura em streaming e mede se o ritmo se sustenta.
 *
 * O que está sendo verificado não é "funciona", é "continua respondendo": a reconstrução fica
 * mais cara a cada lote absorvido, e o risco real é a UI travar progressivamente até o fim da
 * varredura. Aqui isso aparece como custo por reconstrução crescendo sem o intervalo
 * acompanhar.
 *
 * node /tmp/streaming.mjs <caminho> [teto]
 */

const BATCH = 2000;

async function walk(root, current, onBatch, buffer, counter, budget) {
  let entries;
  try {
    entries = await readdir(current, { withFileTypes: true });
  } catch { return; }

  for (const entry of entries) {
    if (counter.total >= budget) return;
    const full = join(current, entry.name);
    const rel = relative(root, full).split(sep).join('/');

    if (entry.isDirectory()) {
      if (isIgnoredPath(`${rel}/x`)) continue;
      await walk(root, full, onBatch, buffer, counter, budget);
      continue;
    }
    if (!entry.isFile()) continue;

    try {
      const info = await stat(full);
      buffer.push({ path: rel, sizeBytes: info.size, modifiedAt: new Date(info.mtimeMs).toISOString() });
      counter.total += 1;
      if (buffer.length >= BATCH) {
        onBatch(buffer.splice(0, buffer.length));
      }
    } catch { /* ignora */ }
  }
}

const root = process.argv[2];
const budget = Number(process.argv[3] ?? 100_000);
if (!root) { console.error('uso: streaming <caminho> [teto]'); process.exit(1); }

const state = newIngest();
registerVolume(state, {
  id: 'C:', label: 'Sistema', mountPoint: root, kind: 'fixed',
  totalBytes: 512 * 1024 ** 3, freeBytes: 91 * 1024 ** 3,
});

const rebuilds = [];
let snapshot = null;

function onBatch(files) {
  absorb(state, 'C:', files);
  const now = Date.now();
  if (!shouldRebuild(state, now)) return;
  const t0 = Date.now();
  snapshot = rebuild(state, now);
  rebuilds.push({
    atFiles: state.totalFiles,
    ms: Date.now() - t0,
    cities: snapshot.cities.length,
    interval: Math.round(state.interval),
  });
}

const buffer = [];
const counter = { total: 0 };
const started = Date.now();
await walk(root, root, onBatch, buffer, counter, budget);
if (buffer.length > 0) absorb(state, 'C:', buffer);
snapshot = rebuild(state, Date.now());
const elapsed = Date.now() - started;

console.log(`raiz: ${root}`);
console.log(`arquivos: ${state.totalFiles.toLocaleString('pt-BR')}   varredura total ${elapsed}ms`);
console.log(`reconstruções durante a varredura: ${rebuilds.length}\n`);

console.log('  arquivos    custo   intervalo   cidades');
for (const r of rebuilds) {
  console.log(
    `${String(r.atFiles).padStart(10)} ${String(r.ms + 'ms').padStart(8)} ` +
    `${String(r.interval + 'ms').padStart(11)} ${String(r.cities).padStart(9)}`,
  );
}

const worst = rebuilds.reduce((m, r) => Math.max(m, r.ms), 0);
const totalRebuildTime = rebuilds.reduce((s, r) => s + r.ms, 0);
const share = elapsed > 0 ? (totalRebuildTime / elapsed) * 100 : 0;

console.log(`\nmundo final: ${snapshot.cities.length} cidades, ${snapshot.bounds.length} território(s)`);
console.log(`pior reconstrução: ${worst}ms`);
console.log(`tempo em reconstrução: ${totalRebuildTime}ms (${share.toFixed(1)}% da varredura)`);

const problems = [];
// Um quadro a 60fps tem 16ms. Reconstruir bloqueia a thread principal, então qualquer coisa
// acima de ~250ms é uma engasgada perceptível; acima de 500ms parece travamento.
if (worst > 500) problems.push(`reconstrução de ${worst}ms trava a interface`);
if (share > 40) problems.push(`${share.toFixed(0)}% do tempo em reconstrução: ritmo não está segurando`);
if (snapshot.bounds.length === 0) problems.push('território não produziu fronteira');
for (const city of snapshot.cities) {
  if (!Number.isFinite(city.position[0])) problems.push(`${city.name}: posição inválida`);
}

console.log(`\nveredito: ${problems.length === 0 ? 'ritmo se sustenta' : 'PROBLEMAS'}`);
for (const p of problems) console.log(`  - ${p}`);
