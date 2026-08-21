import { useMemo } from 'react';
import { Line } from '@react-three/drei';
import type { TerritoryBounds } from '../../domain/layout';
import { PALETTE } from '../../domain/cityColors';
import { GroundLabel } from '../city/GroundLabel';

interface Props {
  bounds: TerritoryBounds;
  label: string;
  /** 0..1 — fração de espaço ocupado no volume */
  usage?: number;
}

/**
 * Fronteira de território: o volume (HD, SSD, pendrive) desenhado como país.
 *
 * A metáfora funciona porque volumes são fisicamente discretos, são poucos, e o limite entre
 * dois é real — um arquivo está num disco OU no outro, nunca nos dois. É a única fronteira
 * neste mundo que não é convenção de apresentação: pastas são escolha humana, projetos são
 * heurística nossa, mas o volume é hardware.
 *
 * Por isso é desenhada como linha rasgada e não como plataforma sólida: fronteira delimita,
 * não sustenta. Elevar o território a uma laje faria o volume parecer conter as cidades da
 * mesma forma que uma cidade contém prédios, e são relações diferentes.
 */
function borderPath(halfX: number, halfZ: number, y: number) {
  const bevel = Math.min(halfX, halfZ) * 0.12;
  return [
    [-halfX + bevel, y, -halfZ],
    [halfX - bevel, y, -halfZ],
    [halfX, y, -halfZ + bevel],
    [halfX, y, halfZ - bevel],
    [halfX - bevel, y, halfZ],
    [-halfX + bevel, y, halfZ],
    [-halfX, y, halfZ - bevel],
    [-halfX, y, -halfZ + bevel],
    [-halfX + bevel, y, -halfZ],
  ] as Array<[number, number, number]>;
}

export function TerritoryBorder({ bounds, label, usage }: Props) {
  const [cx, cz] = bounds.center;
  const [halfX, halfZ] = bounds.half;

  const outline = useMemo(() => borderPath(halfX, halfZ, 0.02), [halfX, halfZ]);
  const inner = useMemo(
    () => borderPath(halfX - 1.4, halfZ - 1.4, 0.02),
    [halfX, halfZ],
  );

  // Disco cheio esquenta a fronteira. É o único sinal de estado que o volume tem por si só, e
  // é o que o usuário quer saber antes de qualquer coisa ao olhar para um HD.
  const hot = usage !== undefined && usage >= 0.9;
  const color = hot ? PALETTE.amber : PALETTE.cyanDim;

  return (
    <group position={[cx, 0, cz]}>
      <Line points={outline} color={color} lineWidth={1.6} transparent opacity={0.55} />
      {/* Linha interna tracejada: dá a espessura de fronteira de atlas sem virar parede. */}
      <Line
        points={inner}
        color={color}
        lineWidth={1}
        dashed
        dashSize={1.6}
        gapSize={1.2}
        transparent
        opacity={0.25}
      />
      <GroundLabel
        text={label}
        color={color}
        opacity={0.75}
        position={[halfX * 0.62 - 1.2, 0.03, -halfZ * 0.62 - 1.2]}
        size={2.1}
      />
    </group>
  );
}
