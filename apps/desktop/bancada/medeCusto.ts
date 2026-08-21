import { readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { buildCityGeometry } from '../src/3d/buildings/cityGeometry.ts';
import { buildWorld } from '../src/domain/indexing.ts';
import { classifyVolume } from '../src/platform/classify.ts';

/**
 * Mede o CUSTO DE UM REBUILD contra um disco de verdade, sem navegador no meio.
 *
 * Por que sem navegador: a bancada de Playwright roda em renderização por SOFTWARE
 * (SwiftShader). Ali, uma cidade de 2 500 prédios já domina o relógio, e qualquer medição de
 * "quanto tempo o app leva para indexar" acaba medindo o renderizador de mentira, não o
 * aplicativo. Este arquivo isola as três etapas de CPU que rodam na thread principal a cada
 * lote absorvido — que é onde a interface realmente congela.
 *
 *   npx esbuild bancada/medeCusto.ts --bundle --platform=node --format=esm --outfile=/tmp/m.mjs
 *   node --max-old-space-size=6000 /tmp/m.mjs "C:/"
 *
 * Medido em 21/08/2026, C: com 826.864 arquivos:
 *   classifyVolume 1149 ms · buildWorld 14 ms · geometria 245 ms  →  1,4 s por rebuild
 *
 * O número que importa é o TOTAL: ele é gasto na thread principal, com a interface parada, e
 * se repete a cada reconstrução durante a varredura inteira.
 */

interface Arquivo {
  path: string;
  sizeBytes: number;
  modifiedAt: string;
}

async function anda(raiz: string, atual: string, saida: Arquivo[]) {
  let entradas;
  try {
    entradas = await readdir(atual, { withFileTypes: true });
  } catch {
    return; // sem permissão é o caso normal no Windows
  }
  for (const e of entradas) {
    const full = join(atual, e.name);
    if (e.isDirectory()) {
      await anda(raiz, full, saida);
      continue;
    }
    if (!e.isFile()) continue;
    try {
      const i = await stat(full);
      saida.push({
        path: relative(raiz, full).split(sep).join('/'),
        sizeBytes: i.size,
        modifiedAt: new Date(i.mtimeMs).toISOString(),
      });
    } catch { /* sumiu entre listar e ler */ }
  }
}

const raiz = process.argv[2] ?? 'C:/';
const arquivos: Arquivo[] = [];

let t = Date.now();
await anda(raiz, raiz, arquivos);
console.log(
  `varredura (node): ${arquivos.length.toLocaleString('pt-BR')} arquivos em ` +
  `${((Date.now() - t) / 1000).toFixed(1)}s`,
);

const agora = Date.now();

t = Date.now();
const classificado = classifyVolume(arquivos, { territoryId: 'C:', now: agora });
const tClass = Date.now() - t;

t = Date.now();
const mundo = buildWorld(classificado.projects, agora);
const tMundo = Date.now() - t;

t = Date.now();
let predios = 0;
for (const cidade of mundo.cities) {
  const g = buildCityGeometry(cidade.nodes);
  predios += cidade.nodes.length;
  g.solid.dispose();
  g.edges.dispose();
}
const tGeo = Date.now() - t;

console.log(`classifyVolume : ${String(tClass).padStart(5)} ms   → ${classificado.projects.length} cidades`);
console.log(`buildWorld     : ${String(tMundo).padStart(5)} ms   → ${mundo.cities.length} cidades, ${mundo.links.length} ligações`);
console.log(`geometria 3D   : ${String(tGeo).padStart(5)} ms   → ${predios.toLocaleString('pt-BR')} prédios`);
console.log(`TOTAL por rebuild: ${tClass + tMundo + tGeo} ms  (thread principal, interface parada)`);

// Distribuição por classe do mundo montado — mostra se a cidade está dizendo algo.
const porClasse = new Map<string, number>();
for (const c of mundo.cities) porClasse.set(c.classe, (porClasse.get(c.classe) ?? 0) + 1);
console.log('\ncidades por classe:', Object.fromEntries([...porClasse].sort((a, b) => b[1] - a[1])));

if (tClass + tMundo + tGeo > 500) {
  console.log(
    '\n⚠ acima de 500 ms a interface trava de forma perceptível a cada reconstrução.\n' +
    '  Ver docs/40_MELHORIAS.md — item "classificação incremental / worker".',
  );
}
