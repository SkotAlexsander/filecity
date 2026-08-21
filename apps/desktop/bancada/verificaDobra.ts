import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { foldIntoProjects, isIgnoredPath, isManifest } from '../src/platform/scan.ts';
import { buildWorld } from '../src/domain/indexing.ts';

/**
 * Harness de verificação: roda a dobra pura contra um diretório de verdade.
 *
 * Existe porque a dobra é a peça que vai receber disco real, e testá-la com dados inventados
 * verificaria só que a invenção bate consigo mesma. Aqui ela come uma árvore com todas as
 * irregularidades reais — arquivos de zero byte, nomes com acento, aninhamento fundo,
 * node_modules gigante — que é onde as regras quebram.
 *
 * Uso: node --experimental-strip-types bancada/verificaDobra.ts <caminho>
 */

const MANIFEST_LIMIT = 256 * 1024;

async function walk(root, current, out, budget) {
  let entries;
  try {
    entries = await readdir(current, { withFileTypes: true });
  } catch {
    // Pasta sem permissão de leitura não derruba a varredura inteira.
    return;
  }

  for (const entry of entries) {
    if (out.length >= budget) return;
    const full = join(current, entry.name);
    const rel = relative(root, full).split(sep).join('/');
    if (isIgnoredPath(`${rel}/x`) || isIgnoredPath(rel)) continue;

    if (entry.isDirectory()) {
      await walk(root, full, out, budget);
      continue;
    }
    if (!entry.isFile()) continue;

    try {
      const info = await stat(full);
      const file = {
        path: rel,
        sizeBytes: info.size,
        modifiedAt: new Date(info.mtimeMs).toISOString(),
      };
      if (isManifest(rel) && info.size <= MANIFEST_LIMIT) {
        file.text = await readFile(full, 'utf8');
      }
      out.push(file);
    } catch {
      /* arquivo sumiu entre listar e ler — ignora */
    }
  }
}

const root = process.argv[2];
if (!root) {
  console.error('uso: verificaDobra.ts <caminho>');
  process.exit(1);
}

const files = [];
const started = Date.now();
await walk(root, root, files, 50_000);
const walked = Date.now();

const projects = foldIntoProjects(files, { now: Date.now() });
const world = buildWorld(projects, Date.now());
const finished = Date.now();

console.log(`raiz: ${root}`);
console.log(`arquivos varridos: ${files.length}  (${walked - started}ms)`);
console.log(`dobra + mundo: ${finished - walked}ms`);
console.log(`projetos: ${projects.length}   cidades: ${world.cities.length}   conexões: ${world.links.length}\n`);

for (const city of world.cities) {
  const project = projects.find((p) => p.id === city.id);
  const truncated = project.totalFiles > project.files.length
    ? `  (truncado de ${project.totalFiles})`
    : '';
  const deps = project.dependsOn ? `  depende: ${project.dependsOn.join(', ')}` : '';
  console.log(
    `${city.name.padEnd(22)} ${String(city.fileCount).padStart(5)} arq  ` +
    `${String(city.nodes.length).padStart(4)} prédios  raio ${city.radius.toFixed(1).padStart(5)}  ` +
    `pos ${city.position.map((n) => n.toFixed(0).padStart(4)).join(',')}  ${city.status}${truncated}${deps}`,
  );
}

// Invariantes que precisam valer para qualquer disco, não só para este.
const problems = [];
const positions = new Map();
for (const city of world.cities) {
  if (!Number.isFinite(city.position[0]) || !Number.isFinite(city.position[1])) {
    problems.push(`${city.name}: posição não finita`);
  }
  const key = city.position.join(',');
  if (positions.has(key)) problems.push(`${city.name} e ${positions.get(key)} na mesma posição`);
  positions.set(key, city.name);

  for (const node of city.nodes) {
    if (!Number.isFinite(node.height) || node.height <= 0) {
      problems.push(`${city.name}/${node.name}: altura inválida (${node.height})`);
    }
    if (Math.abs(node.offset[0]) > city.radius * 1.6) {
      problems.push(`${city.name}/${node.name}: prédio fora da plataforma`);
    }
  }
  if (city.nodes.length > 0 && city.fileCount < city.nodes.length) {
    problems.push(`${city.name}: fileCount (${city.fileCount}) menor que prédios`);
  }
}

// Determinismo: indexar duas vezes tem que dar exatamente o mesmo mundo (Lei II).
const repeat = buildWorld(foldIntoProjects(files, { now: 1_700_000_000_000 }), 1_700_000_000_000);
const again = buildWorld(foldIntoProjects(files, { now: 1_700_000_000_000 }), 1_700_000_000_000);
if (JSON.stringify(repeat) !== JSON.stringify(again)) {
  problems.push('layout NÃO é determinístico entre execuções');
}

console.log(`\ninvariantes: ${problems.length === 0 ? 'todas ok' : `${problems.length} problema(s)`}`);
for (const problem of problems.slice(0, 12)) console.log(`  - ${problem}`);
