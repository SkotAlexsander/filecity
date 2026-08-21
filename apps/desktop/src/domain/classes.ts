/**
 * CLASSES DE CONTEÚDO — o que aquilo é, e o quanto você pode mexer.
 *
 * Um gerenciador de arquivos comum trata `C:/Windows` e `C:/Users/você/Documentos` como a mesma
 * coisa: duas pastas, dois ícones amarelos idênticos. São opostos em tudo que importa. Uma você
 * nunca deve tocar e nunca vai ler; a outra é o motivo do computador existir. A cidade tinha o
 * mesmo defeito — 80 plataformas cyan, todas afirmando a mesma importância.
 *
 * Aqui cada caminho ganha três leituras independentes:
 *
 *   CLASSE     o que é (sistema, programa, trabalho, pessoal, descartável, comum)
 *   NÍVEL      quanto pesa na atenção — 0 a 5, usado para ordenar e para escurecer o resto
 *   ACESSO     o que acontece se você mexer (livre, protegido)
 *
 * ⚠️ LEI II — isto é INFERÊNCIA, não fato confirmado. `C:/Windows` ser sistema é praticamente
 * certo; uma pasta chamada `build` ser descartável é um palpite bom que às vezes erra. Por isso
 * a classe NUNCA bloqueia uma ação: no máximo ela avisa e pede confirmação. Um gerenciador que
 * se recusa a abrir uma pasta porque *acha* que ela é do sistema é pior que um que erra a cor.
 *
 * ⚠️ LEI X (estendida nesta sessão) — a cor de CLASSE e a cor de ESTADO ocupam canais
 * diferentes e nunca se misturam. Ver `cityColors.ts`.
 */

export type Classe = 'trabalho' | 'pessoal' | 'comum' | 'programa' | 'sistema' | 'descartavel';

export interface Classificacao {
  classe: Classe;
  /** 0 (descartável) a 5 (trabalho). Ordena listas e decide o que ganha luz na cidade. */
  nivel: number;
  /** mexer aqui exige confirmação: quebra o sistema, ou é de outro programa (Lei XIX) */
  protegido: boolean;
  /** rótulo curto para a interface */
  rotulo: string;
  /** por que este caminho caiu nesta classe — vira o `title` do item, e é o que torna a
   *  inferência auditável em vez de mágica */
  motivo: string;
}

interface Perfil {
  nivel: number;
  protegido: boolean;
  rotulo: string;
}

const PERFIS: Record<Classe, Perfil> = {
  trabalho: { nivel: 5, protegido: false, rotulo: 'Trabalho' },
  pessoal: { nivel: 4, protegido: false, rotulo: 'Pessoal' },
  comum: { nivel: 3, protegido: false, rotulo: 'Comum' },
  programa: { nivel: 2, protegido: true, rotulo: 'Programa' },
  sistema: { nivel: 1, protegido: true, rotulo: 'Sistema' },
  descartavel: { nivel: 0, protegido: false, rotulo: 'Descartável' },
};

/** Ordem de exibição: o que você usa primeiro, no topo. */
export const ORDEM_CLASSES: Classe[] = [
  'trabalho', 'pessoal', 'comum', 'programa', 'sistema', 'descartavel',
];

export const CLASSE_ROTULO: Record<Classe, string> = {
  trabalho: 'Trabalho', pessoal: 'Pessoal', comum: 'Comum',
  programa: 'Programa', sistema: 'Sistema', descartavel: 'Descartável',
};

/** Uma frase por classe, para a legenda. Sem isso a cor vira enfeite (Lei III). */
export const CLASSE_EXPLICACAO: Record<Classe, string> = {
  trabalho: 'código, projetos, o que você constrói',
  pessoal: 'documentos, fotos, downloads — seus',
  comum: 'sem sinal forte de origem',
  programa: 'de um programa instalado — não edite à mão',
  sistema: 'do Windows — mexer quebra a máquina',
  descartavel: 'cache e build: some sem dor, volta sozinho',
};

/* ─── vocabulário ────────────────────────────────────────────────────────── */

/** Pastas cujo conteúdo é reconstruível: apagar dói zero e libera muito espaço. */
const SEG_DESCARTAVEL = new Set([
  'node_modules', '__pycache__', '.cache', 'cache', 'caches', 'temp', 'tmp', 'temporary internet files',
  '.venv', 'venv', 'target', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit',
  '.parcel-cache', '.turbo', '.gradle', '.m2', 'bower_components', '.pytest_cache',
  '.mypy_cache', '.ruff_cache', 'coverage', 'crashdumps', 'minidump', '$recycle.bin',
  'windows.old', 'msocache', '.sass-cache', 'obj', 'debug', 'release', 'thumbnails',
]);

/**
 * Pastas do sistema, mas SÓ na primeira gaveta do volume (`C:/Windows`, `C:/Boot`).
 *
 * A separação em duas listas nasceu de uma falha da bancada: `fonts`, `drivers` e `installer`
 * estavam numa lista única, testada até o 3º nível — e `B:/site/fonts/inter.woff2` era
 * classificado como parte do Windows. São nomes genéricos que só significam "sistema" quando
 * estão DENTRO de `C:/Windows`, e ali já são pegos por herança.
 */
const SEG_SISTEMA_RAIZ = new Set([
  'windows', 'system volume information', 'recovery', 'boot', 'efi', 'perflogs',
  'config.msi', '$winreagent', '$windows.~bt', '$windows.~ws', 'documents and settings',
]);

/** Nomes que não existem fora do sistema, em qualquer profundidade. */
const SEG_SISTEMA_FORTE = new Set(['winsxs', 'system32', 'syswow64']);

/** Perfis que o Windows cria e ninguém usa — só valem logo abaixo de `Users`. */
const PERFIS_SISTEMA = new Set(['all users', 'default', 'defaultuser0', 'default user']);

/** Onde programas instalados moram. */
const SEG_PROGRAMA = new Set([
  'program files', 'program files (x86)', 'programdata', 'appdata', 'steamapps',
  'common files', 'windowsapps', 'packages', 'chocolatey', 'scoop', 'winget',
]);

/** Onde as suas coisas moram. */
const SEG_PESSOAL = new Set([
  'documents', 'documentos', 'desktop', 'área de trabalho', 'area de trabalho',
  'downloads', 'pictures', 'imagens', 'videos', 'vídeos', 'music', 'músicas', 'musicas',
  'onedrive', 'dropbox', 'google drive', 'meus documentos', 'favorites', 'favoritos',
  'saved games', 'contacts', 'links', 'searches',
]);

/** Onde você constrói coisas. */
const SEG_TRABALHO = new Set([
  'src', 'source', 'lib', 'app', 'apps', 'packages', 'projetos', 'projects', 'repos',
  'repositories', 'code', 'codigo', 'código', 'dev', 'workspace', 'git', 'github',
  '10-projetos', '30-sistema', 'components', 'hooks', 'domain', 'tests', '__tests__',
]);

/** Arquivos que só existem porque um programa existe. */
const EXT_PROGRAMA = new Set([
  'exe', 'msi', 'dll', 'sys', 'ocx', 'cpl', 'drv', 'appx', 'msix', 'msu', 'cab',
  'jar', 'apk', 'deb', 'rpm', 'dmg', 'pkg', 'bin', 'so', 'dylib', 'lnk',
]);

/** Arquivos que são código ou documentação de código. */
const EXT_TRABALHO = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rs', 'go', 'java', 'kt', 'swift',
  'c', 'cpp', 'cc', 'h', 'hpp', 'cs', 'rb', 'php', 'sh', 'ps1', 'bat', 'sql', 'r',
  'json', 'yaml', 'yml', 'toml', 'ini', 'xml', 'html', 'htm', 'css', 'scss', 'sass',
  'less', 'vue', 'svelte', 'astro', 'md', 'mdx', 'ipynb', 'lua', 'dart', 'ex', 'exs',
]);

/** Documentos e mídia — o que você criou ou guardou, não o que um programa gerou. */
const EXT_PESSOAL = new Set([
  'doc', 'docx', 'odt', 'rtf', 'pdf', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp',
  'epub', 'mobi', 'txt', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'bmp', 'tif', 'tiff',
  'svg', 'psd', 'ai', 'raw', 'cr2', 'nef', 'mp4', 'mkv', 'mov', 'avi', 'webm', 'wmv',
  'mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'zip', 'rar', '7z',
]);

/** Arquivos soltos que são do sistema mesmo estando na raiz. */
const NOMES_SISTEMA = new Set([
  'pagefile.sys', 'hiberfil.sys', 'swapfile.sys', 'bootmgr', 'ntldr', 'ntdetect.com',
  'bootsect.bak', 'ntuser.dat', 'ntuser.ini', 'desktop.ini', 'boot.ini', 'io.sys',
  'msdos.sys', 'autoexec.bat', 'config.sys', 'dumpstack.log.tmp',
]);

/** Marcadores que provam que uma pasta é uma unidade de trabalho — os mesmos do classificador
 *  de disco (`platform/classify.ts`), repetidos aqui de propósito: lá eles cortam a cidade,
 *  aqui eles pintam a pasta. Unificar os dois amarraria duas decisões que evoluem separadas. */
export const MARCADORES_PROJETO = new Set([
  '.git', 'package.json', 'cargo.toml', 'pyproject.toml', 'go.mod', 'pom.xml',
  'build.gradle', 'gemfile', 'composer.json', 'requirements.txt', 'makefile',
  'cmakelists.txt', '.obsidian', 'tsconfig.json', 'claude.md', 'readme.md',
]);

/* ─── classificação ──────────────────────────────────────────────────────── */

function extensaoDe(nome: string): string {
  const ponto = nome.lastIndexOf('.');
  return ponto > 0 ? nome.slice(ponto + 1).toLowerCase() : '';
}

function monte(classe: Classe, motivo: string): Classificacao {
  const perfil = PERFIS[classe];
  return { classe, motivo, ...perfil };
}

/**
 * Classifica um caminho.
 *
 * A ORDEM das regras é a regra. Descartável vem antes de tudo porque `node_modules` dentro de um
 * projeto é descartável, não trabalho — e o teste de trabalho casaria primeiro se viesse antes.
 * Nome de arquivo do sistema vem antes de pasta porque `pagefile.sys` mora na raiz de `C:`, que
 * não casa com nenhum segmento.
 *
 * @param caminho absoluto, com barras normais (`C:/Users/x/a.ts`)
 * @param kind    pasta ou arquivo — muda o peso das extensões
 * @param irmaos  nomes que dividem a pasta com este item, quando conhecidos. É o que permite
 *                detectar "esta pasta É um projeto" olhando para um `package.json` ao lado.
 */
export function classificar(
  caminho: string,
  kind: 'file' | 'folder',
  irmaos?: readonly string[],
): Classificacao {
  const p = caminho.toLowerCase().replace(/\\/g, '/');
  const segmentos = p.split('/').filter(Boolean);
  const nome = segmentos[segmentos.length - 1] ?? '';
  const ext = kind === 'file' ? extensaoDe(nome) : '';

  // 1. Descartável ganha de todo mundo — inclusive de estar dentro de um projeto.
  for (const seg of segmentos) {
    if (SEG_DESCARTAVEL.has(seg)) {
      return monte('descartavel', `dentro de "${seg}" — conteúdo reconstruível`);
    }
  }
  if (ext === 'log' || ext === 'tmp' || ext === 'bak' || ext === 'old' || ext === 'chk') {
    return monte('descartavel', `arquivo .${ext} — descartável por natureza`);
  }

  // 2. Arquivo de sistema pelo nome, esteja onde estiver.
  if (kind === 'file' && NOMES_SISTEMA.has(nome)) {
    return monte('sistema', `"${nome}" é arquivo do próprio Windows`);
  }

  // 3. Sistema. A pasta-raiz manda em tudo que está abaixo dela; um nome genérico só conta se
  //    for inconfundível. `C:/Windows/Fonts` é sistema por herança; `B:/site/fonts` não é nada.
  if (segmentos.length > 1 && SEG_SISTEMA_RAIZ.has(segmentos[1])) {
    return monte('sistema', `sob "${segmentos[1]}" — parte do sistema operacional`);
  }
  for (const seg of segmentos) {
    if (SEG_SISTEMA_FORTE.has(seg)) {
      return monte('sistema', `sob "${seg}" — parte do sistema operacional`);
    }
  }
  if (segmentos.length > 2 && segmentos[1] === 'users' && PERFIS_SISTEMA.has(segmentos[2])) {
    return monte('sistema', `perfil "${segmentos[2]}" é do Windows, não seu`);
  }
  // `ProgramData` inteiro é de programa; a fatia da Microsoft dentro dele é do sistema.
  if (segmentos.length > 2 && segmentos[1] === 'programdata' && segmentos[2] === 'microsoft') {
    return monte('sistema', 'sob "ProgramData/Microsoft" — parte do sistema operacional');
  }

  // 4. Marcador de projeto entre os irmãos: prova forte de unidade de trabalho. Vem ANTES de
  //    programa porque um projeto dentro de `AppData` continua sendo um projeto.
  if (irmaos && irmaos.some((n) => MARCADORES_PROJETO.has(n.toLowerCase()))) {
    const qual = irmaos.find((n) => MARCADORES_PROJETO.has(n.toLowerCase()));
    return monte('trabalho', `a pasta tem "${qual}" — é uma unidade de trabalho`);
  }
  if (kind === 'file' && MARCADORES_PROJETO.has(nome)) {
    return monte('trabalho', `"${nome}" marca uma unidade de trabalho`);
  }

  // 5. Programas instalados.
  for (const seg of segmentos) {
    if (SEG_PROGRAMA.has(seg)) {
      return monte('programa', `sob "${seg}" — pertence a um programa instalado`);
    }
  }
  if (EXT_PROGRAMA.has(ext)) {
    return monte('programa', `arquivo .${ext} — executável ou biblioteca`);
  }

  // 6. Trabalho por localização, depois por extensão.
  for (const seg of segmentos) {
    if (SEG_TRABALHO.has(seg)) {
      return monte('trabalho', `sob "${seg}" — área de construção`);
    }
  }
  if (EXT_TRABALHO.has(ext)) {
    return monte('trabalho', `arquivo .${ext} — código ou configuração`);
  }

  // 7. Pessoal por localização, depois por extensão.
  for (const seg of segmentos) {
    if (SEG_PESSOAL.has(seg)) {
      return monte('pessoal', `sob "${seg}" — sua área`);
    }
  }
  if (EXT_PESSOAL.has(ext)) {
    return monte('pessoal', `arquivo .${ext} — documento ou mídia`);
  }

  // 8. `C:/Users/<alguém>` sem mais nada: é área de usuário.
  if (segmentos.length >= 2 && (segmentos[0] === 'users' || segmentos[1] === 'users')) {
    return monte('pessoal', 'dentro da pasta de usuário');
  }

  return monte('comum', 'sem sinal forte — tratado como conteúdo comum');
}

/**
 * Classe de uma CIDADE (um projeto/pasta grande), a partir do caminho e do que ela contém.
 *
 * Difere de `classificar` num ponto: uma cidade herda a classe mais *significativa* do que
 * carrega, não a do seu caminho isolado. `C:/Program Files` com um projeto dentro continua
 * sendo programa; mas `D:/coisas` cheia de `.ts` é trabalho, mesmo com nome de nada.
 */
export function classificarCidade(
  caminho: string,
  nomesDeConteudo: readonly string[],
): Classificacao {
  const base = classificar(caminho, 'folder');
  // Caminho já deu resposta forte (sistema, programa, descartável): o conteúdo não muda isso.
  if (base.classe !== 'comum') return base;

  const votos = new Map<Classe, number>();
  for (const nome of nomesDeConteudo.slice(0, 200)) {
    const c = classificar(`${caminho}/${nome}`, nome.endsWith('/') ? 'folder' : 'file').classe;
    votos.set(c, (votos.get(c) ?? 0) + 1);
  }
  votos.delete('comum');
  if (votos.size === 0) return base;

  let vencedora: Classe = 'comum';
  let maior = 0;
  for (const [classe, n] of votos) {
    if (n > maior) { maior = n; vencedora = classe; }
  }
  const total = nomesDeConteudo.length || 1;
  // Maioria fraca não vira classe: 3 arquivos `.ts` em 200 não fazem da pasta um projeto.
  if (maior / Math.min(total, 200) < 0.25) return base;
  return monte(vencedora, `a maior parte do conteúdo é ${PERFIS[vencedora].rotulo.toLowerCase()}`);
}
