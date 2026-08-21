/**
 * Aleatoriedade COM SEMENTE — a única permitida neste projeto.
 *
 * `Math.random()` está fora em qualquer coisa que posicione ou dimensione o mundo: indexar o
 * mesmo disco duas vezes tem que devolver a mesma cidade, senão a memória espacial — o único
 * motivo de existir uma cidade em vez de uma lista — vira ruído a cada abertura (Leis VII/VIII).
 *
 * Estava duplicado em `layout.ts`; virou módulo quando o tráfego aéreo passou a precisar do
 * mesmo gerador.
 */

/** mulberry32: rápido, distribuição boa o bastante para layout, 32 bits de estado. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a: hash estável de string → semente. O id da cidade deriva do caminho no disco, então
 *  a mesma pasta cai sempre no mesmo lugar mesmo que a ordem de leitura mude. */
export function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Suavização independente de taxa de quadros.
 *
 * `valor += (alvo - valor) * (delta * taxa)` é o erro clássico de animação: a velocidade passa
 * a depender do FPS, então a mesma transição fica lenta a 30 Hz e brusca a 144 Hz — e pode até
 * passar do alvo se um quadro demorar. O decaimento exponencial é a forma correta: em qualquer
 * taxa, a fração restante após `dt` segundos é a mesma.
 */
export function smoothFactor(rate: number, delta: number): number {
  return 1 - Math.exp(-rate * delta);
}
