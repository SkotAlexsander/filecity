import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { PALETTE } from '../../domain/cityColors';

interface Mast {
  x: number;
  z: number;
  height: number;
  phase: number;
}

/** Posições fixas, escolhidas à mão pra cair nos corredores vazios entre as plataformas.
 *  Aleatório aqui seria pior: antena nascendo dentro de cidade ou em cima de rota. */
const MASTS: Mast[] = [
  { x: 0, z: 0, height: 5.5, phase: 0 },
  { x: -2, z: -20, height: 4.2, phase: 1.1 },
  { x: 32, z: -12, height: 6.1, phase: 2.3 },
  { x: 0, z: 26, height: 4.8, phase: 0.7 },
  { x: -33, z: 8, height: 3.6, phase: 1.9 },
  { x: 31, z: 24, height: 4.4, phase: 2.8 },
  { x: -31, z: -24, height: 3.2, phase: 1.4 },
];

// Antenas: escala e ritmo. Escala porque um mastro fino ao lado de uma plataforma revela o
// tamanho dela; ritmo porque o pisca lento é o único movimento fora das rotas — sem ele, uma
// cidade sem tráfego fica congelada e parece bug.
export function Antennas() {
  const groupRef = useRef<Group>(null);
  const masts = useMemo(() => MASTS, []);

  useFrame((state) => {
    const group = groupRef.current;
    if (!group) return;
    const t = state.clock.elapsedTime;

    group.children.forEach((child, i) => {
      const tip = child.children[1];
      if (!tip) return;
      const mast = masts[i];
      // Respiração lenta e dessincronizada. Em fase, viraria pisca-pisca de árvore de natal.
      const pulse = 0.55 + Math.sin(t * 1.1 + mast.phase) * 0.45;
      tip.scale.setScalar(0.7 + pulse * 0.5);
    });
  });

  return (
    <group ref={groupRef}>
      {masts.map((mast, i) => (
        <group key={i} position={[mast.x, 0, mast.z]}>
          <mesh position={[0, mast.height / 2, 0]}>
            <cylinderGeometry args={[0.05, 0.11, mast.height, 6]} />
            <meshStandardMaterial
              color={PALETTE.slab}
              emissive={PALETTE.cyan}
              emissiveIntensity={0.5}
              roughness={0.6}
            />
          </mesh>
          <mesh position={[0, mast.height + 0.18, 0]}>
            <sphereGeometry args={[0.16, 10, 10]} />
            <meshStandardMaterial
              color={PALETTE.white}
              emissive={PALETTE.cyan}
              emissiveIntensity={4}
              toneMapped={false}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}
