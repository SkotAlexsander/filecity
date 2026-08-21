import { CanvasTexture, NearestFilter, RepeatWrapping, type Texture } from 'three';

// Janelas acesas são a única "textura" da cidade — é o que faz um prédio parecer habitado em
// vez de um bloco morto. Geradas em canvas, não em arquivo de imagem: o padrão precisa variar
// com a atividade real do arquivo (doc 06), e um asset fixo não faz isso.
//
// Custo: gerar uma textura por prédio derreteria a GPU com 500+ prédios. Geramos um punhado
// de variantes e cada prédio escolhe uma — a variação de escala/altura já disfarça a repetição.

const VARIANTS = 6;
const CELL = 8;
const COLS = 16;
const ROWS = 32;

const cache = new Map<string, Texture>();

function makeVariant(seed: number, density: number): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = COLS * CELL;
  canvas.height = ROWS * CELL;
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    // Ambiente sem canvas 2D (SSR/teste) — devolve textura vazia em vez de explodir.
    return new CanvasTexture(canvas);
  }

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let s = seed;
  const rand = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };

  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      // Célula (0,0) fica sempre preta: é o texel onde as faces de topo e base dos prédios são
      // colapsadas (ver DARK_UV em cityGeometry). Se uma janela cair aqui, todo telhado acende.
      if (row === 0 && col === 0) continue;
      if (rand() > density) continue;
      // Brilho variado: janela apagada, meia-luz e acesa. Uniforme vira LED, não prédio.
      const lit = 0.35 + rand() * 0.65;
      ctx.fillStyle = `rgba(255,255,255,${lit.toFixed(3)})`;
      ctx.fillRect(col * CELL + 2, row * CELL + 2, CELL - 4, CELL - 4);
    }
  }

  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  // Nearest: janela tem que ser um retângulo nítido. Interpolação transforma em borrão.
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  return texture;
}

/** `activity` (0..1) vira densidade de janelas acesas: arquivo mexido hoje brilha mais. */
export function windowTexture(index: number, activity: number): Texture {
  const variant = Math.abs(Math.floor(index)) % VARIANTS;
  const bucket = Math.round(Math.min(1, Math.max(0, activity)) * 3);
  const key = `${variant}:${bucket}`;

  const cached = cache.get(key);
  if (cached) return cached;

  const texture = makeVariant(variant * 7919 + 13, 0.18 + bucket * 0.16);
  cache.set(key, texture);
  return texture;
}
