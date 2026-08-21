import { useMemo, useRef } from 'react';
import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import type { City } from '../../domain/city';
import { PALETTE, cityAccentColor, classColor } from '../../domain/cityColors';
import { useSelection } from '../../state/selection';
import { CityMesh } from '../buildings/CityMesh';
import { GroundLabel } from './GroundLabel';
import { CityCard } from './CityCard';

interface Props {
  city: City;
}

/** Retângulo com cantos chanfrados, no plano XZ. O chanfro é o que dá a leitura de "placa
 *  tecnológica" em vez de "caixa" — canto reto vira quina dura demais no isométrico. */
function bevelRect(halfW: number, halfD: number, bevel: number, y: number) {
  return [
    [-halfW + bevel, y, -halfD],
    [halfW - bevel, y, -halfD],
    [halfW, y, -halfD + bevel],
    [halfW, y, halfD - bevel],
    [halfW - bevel, y, halfD],
    [-halfW + bevel, y, halfD],
    [-halfW, y, halfD - bevel],
    [-halfW, y, -halfD + bevel],
    [-halfW + bevel, y, -halfD],
  ] as Array<[number, number, number]>;
}

// A cidade = um projeto. A plataforma é o chão elevado que separa o projeto do vazio; a borda
// acesa é a fronteira. Sem borda, prédios de dois projetos vizinhos se confundem no isométrico.
export function CityPlatform({ city }: Props) {
  const groupRef = useRef<Group>(null);
  const { selection, hovered, selectCity, setHovered } = useSelection();

  const [x, z] = city.position;
  const accent = cityAccentColor(city.accent);
  // Canal MATÉRIA (Lei X estendida): a laje e o vazamento de luz no chão dizem O QUE a cidade é.
  // A borda e o rótulo continuam no canal LUZ, dizendo COMO ela está. Os dois nunca se cruzam.
  const materia = classColor(city.classe);
  /**
   * Nível de importância vira BRILHO, não tamanho.
   *
   * Tamanho já está ocupado (é a contagem de arquivos) e mexer nele mentiria sobre o disco.
   * Brilho está livre e é exatamente a metáfora certa: uma pasta de cache tem tanto arquivo
   * quanto um projeto, e vale muito menos atenção — então ela é grande e apagada. `nivel` vai de
   * 0 (descartável) a 5 (trabalho); a faixa 0.45–1 mantém o descartável legível, só recuado.
   */
  const peso = 0.45 + (city.nivel / 5) * 0.55;
  const half = city.radius;
  const isSelected = selection?.cityId === city.id;
  // Alvo direto = a cidade em si, não um prédio dentro dela.
  const isTargeted = isSelected && !selection?.nodeId;
  const isHovered = hovered === city.id;
  const isDimmed = selection !== null && !isSelected;

  const rim = useMemo(() => bevelRect(half, half, half * 0.18, 0.42), [half]);
  const outerRim = useMemo(
    () => bevelRect(half + 0.55, half + 0.55, half * 0.18, 0.06),
    [half],
  );

  useFrame((_, delta) => {
    const group = groupRef.current;
    if (!group) return;
    // Foco: a cidade selecionada sobe um fio. Movimento pequeno, mas resolve a ambiguidade de
    // "qual das quatro está selecionada" sem precisar de contorno extra.
    const wantedY = isSelected ? 0.5 : 0;
    group.position.y += (wantedY - group.position.y) * Math.min(1, delta * 8);
  });

  return (
    <group ref={groupRef} position={[x, 0, z]}>
      {/* Laje. Escura e fosca: é palco, não protagonista. */}
      <mesh
        position={[0, 0.2, 0]}
        onClick={(e) => {
          e.stopPropagation();
          selectCity(city.id);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(city.id);
        }}
        onPointerOut={() => setHovered(null)}
      >
        <boxGeometry args={[half * 2, 0.4, half * 2]} />
        <meshStandardMaterial
          color="#070d15"
          roughness={0.9}
          metalness={0.2}
          emissive={materia}
          emissiveIntensity={(isDimmed ? 0.035 : 0.11) * peso}
        />
      </mesh>

      {/* Borda superior acesa — a fronteira do projeto. Canal LUZ: estado. */}
      <Line
        points={rim}
        color={isTargeted || isHovered ? PALETTE.white : accent}
        lineWidth={isSelected ? 3 : 1.8}
        transparent
        opacity={isDimmed ? 0.35 : 1}
      />

      {/* Halo rente ao chão. Canal MATÉRIA: é o vazamento da laje no grid, então carrega a cor
          da classe. É por ele que se lê o bairro do mapa inteiro de uma olhada — quatro cidades
          violeta juntas são a área de sistema, sem precisar ler um rótulo. */}
      <Line
        points={outerRim}
        color={materia}
        lineWidth={1}
        transparent
        opacity={(isDimmed ? 0.12 : 0.5) * peso}
      />

      <CityMesh city={city} dimmed={isDimmed} />

      <CityCard city={city} half={half} />

      <GroundLabel
        text={city.name}
        color={isTargeted || isHovered ? PALETTE.white : accent}
        opacity={isDimmed ? 0.3 : 1}
        position={[half * 0.62 + 1.5, 0.45, half * 0.62 + 1.5]}
      />
    </group>
  );
}
