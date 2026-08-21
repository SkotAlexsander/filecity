import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { classificar, classificarCidade, ORDEM_CLASSES } from '../src/domain/classes.ts';
import { CLASS_COLORS } from '../src/domain/cityColors.ts';

/**
 * Verifica a CLASSIFICAÇÃO POR CLASSE contra caminhos reais do Windows.
 *
 * Duas partes, porque são dois riscos diferentes:
 *
 *   1. CASOS FIXOS — caminhos cujo veredito é conhecido de antemão. É aqui que se pega a regra
 *      que inverte de sentido: `C:/Windows` virando "comum" seria catastrófico e silencioso.
 *   2. DISCO REAL — varre pastas de verdade e mostra a distribuição. Nenhuma asserção; serve
 *      para ver se a proporção faz sentido (um disco onde 90% é "comum" significa que o
 *      vocabulário não está cobrindo nada, mesmo com todos os casos fixos passando).
 *
 *   node --experimental-strip-types bancada/verificaClasses.ts [caminho-para-varrer]
 */

interface Caso {
  caminho: string;
  kind: 'file' | 'folder';
  esperado: string;
  porque: string;
}

const CASOS: Caso[] = [
  // O que não pode errar: mexer aqui quebra a máquina.
  { caminho: 'C:/Windows', kind: 'folder', esperado: 'sistema', porque: 'a pasta do SO' },
  { caminho: 'C:/Windows/System32/drivers/etc/hosts', kind: 'file', esperado: 'sistema', porque: 'fundo do sistema' },
  { caminho: 'C:/pagefile.sys', kind: 'file', esperado: 'sistema', porque: 'arquivo de troca, na raiz' },
  { caminho: 'C:/Recovery', kind: 'folder', esperado: 'sistema', porque: 'partição de recuperação' },

  // Programas instalados: protegidos, mas não fatais.
  { caminho: 'C:/Program Files/Git/bin/git.exe', kind: 'file', esperado: 'programa', porque: 'binário instalado' },
  { caminho: 'C:/Program Files (x86)/Steam/steam.exe', kind: 'file', esperado: 'programa', porque: 'x86 também' },
  { caminho: 'C:/Users/alexs/AppData/Roaming/Code/User/settings.json', kind: 'file', esperado: 'programa', porque: 'AppData é do programa' },
  { caminho: 'D:/jogo/motor.dll', kind: 'file', esperado: 'programa', porque: '.dll fora de Program Files' },

  // Trabalho.
  { caminho: 'B:/Projeto 9/10-projetos/filecity/apps/desktop/src/main.tsx', kind: 'file', esperado: 'trabalho', porque: 'código sob src' },
  { caminho: 'D:/repos/api/Cargo.toml', kind: 'file', esperado: 'trabalho', porque: 'marcador de projeto' },
  { caminho: 'E:/coisas/anotacao.md', kind: 'file', esperado: 'trabalho', porque: '.md é documentação de código' },

  // Pessoal.
  { caminho: 'C:/Users/alexs/Documents/contrato.pdf', kind: 'file', esperado: 'pessoal', porque: 'documento seu' },
  { caminho: 'C:/Users/alexs/OneDrive/Imagens/foto.jpg', kind: 'file', esperado: 'pessoal', porque: 'mídia sua' },
  { caminho: 'C:/Users/alexs/Downloads', kind: 'folder', esperado: 'pessoal', porque: 'pasta de usuário' },

  // Descartável — e o caso que prova a ORDEM das regras.
  { caminho: 'B:/proj/node_modules/react/index.js', kind: 'file', esperado: 'descartavel', porque: 'node_modules ganha de "código sob proj"' },
  { caminho: 'B:/proj/src/__pycache__/a.pyc', kind: 'file', esperado: 'descartavel', porque: 'cache dentro de src' },
  { caminho: 'C:/Users/alexs/AppData/Local/Temp/x.tmp', kind: 'file', esperado: 'descartavel', porque: 'temp ganha de AppData' },
  { caminho: 'C:/$Recycle.Bin', kind: 'folder', esperado: 'descartavel', porque: 'a lixeira é descartável, não sistema' },

  // Fronteiras que já enganaram: nome do sistema LONGE da raiz não é sistema.
  { caminho: 'C:/Users/alexs/Downloads/windows/tema.png', kind: 'file', esperado: 'pessoal', porque: '"windows" no 4º nível não é o SO' },
  { caminho: 'B:/site/fonts/inter.woff2', kind: 'file', esperado: 'comum', porque: '"fonts" do seu site não é a do Windows' },
];

let falhas = 0;
console.log('CASOS FIXOS\n');
for (const caso of CASOS) {
  const r = classificar(caso.caminho, caso.kind);
  const ok = r.classe === caso.esperado;
  if (!ok) falhas += 1;
  console.log(
    `${ok ? 'ok  ' : 'FALHA'} ${caso.caminho.slice(0, 58).padEnd(59)} ` +
    `${r.classe.padEnd(12)}${ok ? '' : `esperado ${caso.esperado}`}`,
  );
  if (!ok) console.log(`      ${caso.porque} · motivo dado: ${r.motivo}`);
}

// A cidade herda do conteúdo quando o caminho não diz nada.
const cidade = classificarCidade('D:/sem-nome', [
  'index.ts', 'app.ts', 'util.ts', 'tipos.ts', 'main.ts', 'README.md',
]);
if (cidade.classe !== 'trabalho') {
  falhas += 1;
  console.log(`FALHA cidade sem nome com 6 .ts → ${cidade.classe}, esperado trabalho`);
} else {
  console.log(`ok   cidade sem nome, conteúdo decide          ${cidade.classe} (${cidade.motivo})`);
}

// Maioria fraca NÃO promove: 2 em 100 não fazem uma pasta de trabalho.
const fraca = classificarCidade('D:/misto', [
  'a.ts', 'b.ts', ...Array.from({ length: 98 }, (_, i) => `x${i}.dat`),
]);
if (fraca.classe !== 'comum') {
  falhas += 1;
  console.log(`FALHA maioria fraca promoveu para ${fraca.classe}`);
} else {
  console.log('ok   maioria fraca não promove                comum');
}

// Paleta: toda classe precisa de cor, e nenhuma pode repetir outra — cor repetida seria uma
// distinção que a legenda promete e a tela não entrega.
const cores = ORDEM_CLASSES.map((c) => CLASS_COLORS[c]?.cor);
if (cores.some((c) => !c)) { falhas += 1; console.log('FALHA classe sem cor na paleta'); }
if (new Set(cores).size !== cores.length) { falhas += 1; console.log('FALHA duas classes com a mesma cor'); }

console.log(`\n${falhas === 0 ? 'todos os casos fixos passaram' : `${falhas} FALHA(S)`}`);

/* ─── distribuição num disco real ────────────────────────────────────────── */

const raiz = process.argv[2];
if (raiz) {
  const conta = new Map<string, number>();
  const exemplos = new Map<string, string>();
  let vistos = 0;

  /**
   * Orçamento POR RAMO do topo, e não um teto global.
   *
   * A primeira versão desta bancada usava um teto único de 40 mil e andava em ordem alfabética.
   * O resultado dizia "68% do disco é de programa" — e era artefato do medidor: com `Windows`
   * na última letra do alfabeto, a varredura gastava a cota inteira em `Program Files` e nunca
   * chegava na maior pasta do sistema. Cota por ramo mede a forma do disco em vez da ordem do
   * alfabeto.
   */
  const COTA_POR_RAMO = 6_000;

  async function anda(dir: string, profundidade: number, restante: { n: number }) {
    if (restante.n <= 0 || profundidade > 6) return;
    let entradas;
    try {
      entradas = await readdir(dir, { withFileTypes: true });
    } catch {
      return; // sem permissão é o caso normal no Windows, não um erro
    }
    for (const e of entradas) {
      if (restante.n <= 0) return;
      const full = join(dir, e.name).replace(/\\/g, '/');
      const r = classificar(full, e.isDirectory() ? 'folder' : 'file');
      conta.set(r.classe, (conta.get(r.classe) ?? 0) + 1);
      if (!exemplos.has(r.classe)) exemplos.set(r.classe, `${full}  ← ${r.motivo}`);
      vistos += 1;
      restante.n -= 1;
      if (e.isDirectory()) await anda(join(dir, e.name), profundidade + 1, restante);
    }
  }

  const t0 = Date.now();
  const topo = await readdir(raiz, { withFileTypes: true });
  for (const e of topo) {
    const full = join(raiz, e.name).replace(/\\/g, '/');
    const r = classificar(full, e.isDirectory() ? 'folder' : 'file');
    conta.set(r.classe, (conta.get(r.classe) ?? 0) + 1);
    if (!exemplos.has(r.classe)) exemplos.set(r.classe, `${full}  ← ${r.motivo}`);
    vistos += 1;
    if (e.isDirectory()) await anda(join(raiz, e.name), 1, { n: COTA_POR_RAMO });
  }
  const ms = Date.now() - t0;

  console.log(`\nDISCO REAL — ${raiz}  (${vistos.toLocaleString('pt-BR')} itens, ${ms}ms)\n`);
  for (const c of ORDEM_CLASSES) {
    const n = conta.get(c) ?? 0;
    const pct = vistos ? ((n / vistos) * 100).toFixed(1) : '0.0';
    const barra = '█'.repeat(Math.round((n / Math.max(vistos, 1)) * 40));
    console.log(`${c.padEnd(13)}${String(n).padStart(7)}  ${pct.padStart(5)}%  ${barra}`);
    const ex = exemplos.get(c);
    if (ex) console.log(`             ${ex.slice(0, 96)}`);
  }

  const comum = ((conta.get('comum') ?? 0) / Math.max(vistos, 1)) * 100;
  if (comum > 50) {
    console.log(`\n⚠ ${comum.toFixed(0)}% caiu em "comum" — o vocabulário não está cobrindo este disco.`);
  }
}
