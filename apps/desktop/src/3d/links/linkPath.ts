import { Vector3 } from 'three';
import type { City } from '../../domain/city';

export const LINK_Y = 0.12;

/** Distância entre a borda da plataforma e o início da rota. Colada na borda, a rota parece
 *  brotar de dentro do prédio; longe demais, parece desconectada. */
const CLEARANCE = 0.7;

/**
 * Rota ortogonal em L entre duas cidades: anda no eixo X, dobra 90°, anda no eixo Z.
 *
 * Ortogonal e não reta de propósito — diagonal livre num isométrico vira espaguete assim que
 * passam de três conexões, e o ângulo reto é o que faz a malha ler como circuito/rua em vez
 * de grafo abstrato. O canto sempre fica no X do destino e no Z da origem.
 */
export function buildLinkPath(from: City, to: City): Vector3[] {
  const [ax, az] = from.position;
  const [bx, bz] = to.position;

  const dx = bx - ax;
  const dz = bz - az;
  const sx = Math.sign(dx) || 1;
  const sz = Math.sign(dz) || 1;

  // Quando o desalinhamento num eixo é menor que o raio do destino, o trecho perpendicular
  // não teria comprimento suficiente para sair da plataforma: a folga passaria do centro e o
  // trecho apontaria PARA TRÁS, fazendo a rota entrar pelo lado errado. Nesse caso a rota é
  // reta — que é só o caso degenerado do ângulo reto, e continua lendo como circuito.
  const alignedInZ = Math.abs(dz) < to.radius * 0.9;
  const alignedInX = Math.abs(dx) < to.radius * 0.9;

  if (alignedInZ) {
    return [
      new Vector3(ax + sx * (from.radius + CLEARANCE), LINK_Y, az),
      new Vector3(bx - sx * (to.radius + CLEARANCE), LINK_Y, az),
    ];
  }

  if (alignedInX) {
    return [
      new Vector3(ax, LINK_Y, az + sz * (from.radius + CLEARANCE)),
      new Vector3(ax, LINK_Y, bz - sz * (to.radius + CLEARANCE)),
    ];
  }

  // Caso geral: sai no eixo X, dobra 90°, entra no eixo Z. A folga é limitada pela distância
  // disponível — sem esse clamp o mesmo estouro voltaria em layouts apertados.
  const startX = ax + sx * Math.min(from.radius + CLEARANCE, Math.abs(dx));
  const endZ = bz - sz * Math.min(to.radius + CLEARANCE, Math.abs(dz));

  return [
    new Vector3(startX, LINK_Y, az),
    new Vector3(bx, LINK_Y, az),
    new Vector3(bx, LINK_Y, endZ),
  ];
}

/** Comprimentos acumulados — necessários pra mover um pulso em velocidade constante ao longo
 *  da polilinha (sem isso ele acelera nos trechos curtos e arrasta nos longos). */
export function pathLengths(points: Vector3[]) {
  const segments: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const length = points[i].distanceTo(points[i - 1]);
    segments.push(length);
    total += length;
  }
  return { segments, total };
}

/** Posição no ponto `t` (0..1) da polilinha, medido por distância real percorrida. */
export function samplePath(
  points: Vector3[],
  segments: number[],
  total: number,
  t: number,
  out: Vector3,
): Vector3 {
  if (points.length === 0) return out;
  if (points.length === 1 || total === 0) return out.copy(points[0]);

  let remaining = Math.min(Math.max(t, 0), 1) * total;
  for (let i = 0; i < segments.length; i += 1) {
    if (remaining <= segments[i] || i === segments.length - 1) {
      const local = segments[i] === 0 ? 0 : remaining / segments[i];
      return out.copy(points[i]).lerp(points[i + 1], Math.min(local, 1));
    }
    remaining -= segments[i];
  }
  return out.copy(points[points.length - 1]);
}
