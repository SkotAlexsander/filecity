import type { Classe } from './classes';

// Lei X (docs/35): fonte única de semântica de cor/luz.
//
// Mudança da reformulação: a paleta deixa de ser "concreto frio + acento discreto" e passa
// a ser HOLOGRÁFICA — o mundo é escuro quase absoluto e tudo que se vê é luz emitida. A cor
// base do material some quase por completo; o que carrega significado é a emissão.
// Continua valendo a regra antiga: cor = estado, nunca decoração.

export const PALETTE = {
  /** fundo do mundo — quase preto, levemente azulado */
  void: '#04070c',
  /** cyan padrão: entidade viva e saudável */
  cyan: '#22d3ee',
  cyanDim: '#0e7490',
  /** âmbar: trabalho em andamento, atenção suave */
  amber: '#ff8c1a',
  amberDim: '#a3480a',
  /** vermelho: conflito/erro */
  red: '#f43f5e',
  /** verde: confirmação (status ATIVO no HUD) */
  green: '#4ade80',
  /** branco: hover/seleção — sempre transitório, vence o acento de estado */
  white: '#eaf6ff',
  /** malha do chão */
  grid: '#0d4b5c',
  gridHot: '#1a8fa8',
  /** material base dos prédios: escuro o bastante pra sumir sem luz */
  slab: '#0a1119',
} as const;

const STATE_ACCENT: Record<string, string | null> = {
  ACTIVE: PALETTE.cyan,
  SYNCED: PALETTE.cyan,
  BUSY: PALETTE.amber,
  CHANGED: PALETTE.amber,
  WARNING: PALETTE.red,
  CONFLICT: PALETTE.red,
  CALM: PALETTE.cyanDim,
  ARCHIVED: null,
};

export function stateAccentColor(state: string): string | null {
  return STATE_ACCENT[state] ?? null;
}

/** Acento da cidade inteira. Domina os prédios: uma cidade âmbar não tem prédio cyan. */
export function cityAccentColor(accent: 'cyan' | 'amber'): string {
  return accent === 'amber' ? PALETTE.amber : PALETTE.cyan;
}

/* ────────────────────────────────────────────────────────────────────────────
 * LEI X, SEGUNDO CANAL — a cor de CLASSE.
 *
 * A lei original diz "cor = estado, nunca decoração", e as quatro cores acima estão gastas
 * nisso: cyan vivo, âmbar em andamento, vermelho conflito, branco seleção. Faltava dizer O QUE
 * a coisa é — sistema, programa, trabalho seu, lixo reconstruível. Pintar isso com as mesmas
 * quatro cores destruiria as duas leituras de uma vez.
 *
 * A saída é separar por CANAL FÍSICO, não por matiz:
 *
 *   LUZ EMITIDA  (janelas acesas, halo, pulso, linha de conexão)  → ESTADO
 *   MATÉRIA      (laje da plataforma, rótulo, ícone, faixa da lista) → CLASSE
 *
 * Funciona porque os dois canais nunca ocupam o mesmo pixel: a laje é superfície fosca e a
 * emissão é luz por cima dela. Um prédio em conflito numa cidade de sistema fica vermelho
 * aceso sobre base violeta — e as duas informações continuam legíveis.
 *
 * As cores de classe são deliberadamente DESSATURADAS em relação às de estado. Estado grita;
 * classe é o tom da parede. Se a classe brilhar tanto quanto o estado, o mapa vira arco-íris e
 * volta a não dizer nada.
 * ──────────────────────────────────────────────────────────────────────────── */

export const CLASS_COLORS: Record<Classe, { cor: string; dim: string }> = {
  /** verde-menta: o que você constrói */
  trabalho: { cor: '#3ddc97', dim: '#126b4a' },
  /** rosa: o que é seu */
  pessoal: { cor: '#f472b6', dim: '#7d2b53' },
  /** azul-aço: conteúdo sem sinal forte */
  comum: { cor: '#7f9bbd', dim: '#33455c' },
  /** azul-elétrico: de um programa instalado */
  programa: { cor: '#5b9dff', dim: '#1c4478' },
  /** violeta: do sistema operacional */
  sistema: { cor: '#a78bfa', dim: '#453070' },
  /** cinza morto: reconstruível, sem valor — a ausência de cor É a informação */
  descartavel: { cor: '#4a5568', dim: '#232b36' },
};

export function classColor(classe: Classe): string {
  return CLASS_COLORS[classe].cor;
}

export function classColorDim(classe: Classe): string {
  return CLASS_COLORS[classe].dim;
}

/**
 * Publica a paleta de classe como variáveis CSS (`--cls-trabalho`, …).
 *
 * Existe para que o CSS não precise repetir os hexadecimais. Duas cópias da mesma paleta é o
 * tipo de duplicação que não dá erro nenhum: alguém ajusta o violeta na cena 3D, a legenda
 * continua com o violeta antigo, e o mapa passa a discordar da própria legenda em silêncio.
 * Chamado uma vez, no boot, antes do primeiro render.
 */
export function aplicarVariaveisDeClasse(raiz: HTMLElement = document.documentElement): void {
  for (const [classe, { cor, dim }] of Object.entries(CLASS_COLORS)) {
    raiz.style.setProperty(`--cls-${classe}`, cor);
    raiz.style.setProperty(`--cls-${classe}-dim`, dim);
  }
}
