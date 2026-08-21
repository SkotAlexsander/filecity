import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Color, type Mesh, type MeshStandardMaterial } from 'three';
import type { City, CityNode } from '../../domain/city';
import { PALETTE, cityAccentColor, stateAccentColor } from '../../domain/cityColors';
import { useSelection } from '../../state/selection';
import { buildCityGeometry, nodeIndexFromFace } from './cityGeometry';
import { windowTexture } from './windowTexture';

interface Props {
  city: City;
  dimmed: boolean;
}

/** Único mesh de destaque da cidade. Substitui o que antes era troca de material por prédio —
 *  impossível depois da fusão, e desnecessária: no máximo um prédio está ativo por vez. */
function Highlight({ node, tone }: { node: CityNode | null; tone: string }) {
  const meshRef = useRef<Mesh>(null);

  useFrame((_, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    // Cresce a partir do nada em vez de aparecer pronto: o salto seco lê como glitch quando o
    // ponteiro varre vários prédios seguidos.
    const wanted = node ? 1 : 0;
    mesh.scale.y += (wanted - mesh.scale.y) * Math.min(1, delta * 16);
    mesh.visible = mesh.scale.y > 0.02;
  });

  if (!node) return null;

  return (
    <mesh
      ref={meshRef}
      // Levemente maior que o prédio real, senão as duas superfícies brigam por profundidade
      // e a face pisca (z-fighting).
      position={[node.offset[0], node.height / 2, node.offset[1]]}
      scale={[1.04, 1, 1.04]}
      raycast={() => null}
    >
      <boxGeometry args={[node.footprint, node.height, node.footprint]} />
      {/* Intensidade contida: em 2.2 o bloom saturava a caixa inteira e o prédio destacado
          virava uma coluna de luz sem forma — perdia justamente o que se queria olhar. */}
      <meshStandardMaterial
        color={PALETTE.slab}
        emissive={tone}
        emissiveIntensity={1.15}
        transparent
        opacity={0.82}
        toneMapped={false}
      />
    </mesh>
  );
}

// Todos os prédios de uma cidade em 2 draw calls: um sólido fundido e um conjunto de arestas.
export function CityMesh({ city, dimmed }: Props) {
  const materialRef = useRef<MeshStandardMaterial>(null);
  const { selection, hovered, selectNode, setHovered } = useSelection();

  /**
   * Geometria memoizada pela ASSINATURA da forma, não pela identidade do array.
   *
   * Cada lote da varredura produz um mundo novo, com arrays novos; por identidade, as 179
   * cidades refaziam a geometria fundida a cada segundo — meio segundo de trabalho na thread
   * da interface, medido como travadas de até 2,8 s no batimento. Pela assinatura, só a
   * cidade que de fato cresceu paga.
   *
   * `city.nodes` fora das dependências é DELIBERADO e a regra do lint está desligada aqui com
   * o motivo: assinatura igual significa nós equivalentes, então usar o array "velho" produz
   * exatamente a mesma geometria.
   */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { solid, edges } = useMemo(() => buildCityGeometry(city.nodes), [city.shape]);

  // Geometria fundida é grande e vive na GPU. Sem dispose no unmount, trocar de mundo (ou
  // reindexar) vaza a memória de todas as cidades anteriores.
  useEffect(() => {
    return () => {
      solid.dispose();
      edges.dispose();
    };
  }, [solid, edges]);

  const texture = useMemo(() => windowTexture(0, 0.6), []);
  const accent = cityAccentColor(city.accent);

  const activeNode = useMemo(() => {
    const id = selection?.cityId === city.id ? selection.nodeId : null;
    const target = id ?? (hovered && hovered !== city.id ? hovered : null);
    return city.nodes.find((n) => n.id === target) ?? null;
  }, [city.id, city.nodes, selection, hovered]);

  // Estado excepcional (conflito/alerta) fura a cor da cidade; o resto herda o acento dela.
  const highlightTone = useMemo(() => {
    if (!activeNode) return PALETTE.white;
    if (activeNode.state === 'CONFLICT' || activeNode.state === 'WARNING') {
      return stateAccentColor(activeNode.state) ?? PALETTE.white;
    }
    return PALETTE.white;
  }, [activeNode]);

  const accentColor = useMemo(() => new Color(accent), [accent]);

  useFrame((_, delta) => {
    const material = materialRef.current;
    if (!material) return;
    const wanted = dimmed ? 0.22 : 0.75;
    material.emissiveIntensity += (wanted - material.emissiveIntensity) * Math.min(1, delta * 8);
  });

  function nodeAt(event: ThreeEvent<PointerEvent | MouseEvent>): CityNode | null {
    if (event.faceIndex == null) return null;
    return city.nodes[nodeIndexFromFace(event.faceIndex)] ?? null;
  }

  return (
    <group>
      <mesh
        geometry={solid}
        onPointerMove={(e) => {
          e.stopPropagation();
          const node = nodeAt(e);
          if (node) setHovered(node.id);
        }}
        onPointerOut={() => setHovered(null)}
        onClick={(e) => {
          e.stopPropagation();
          const node = nodeAt(e);
          if (node) selectNode(city.id, node.id);
        }}
      >
        <meshStandardMaterial
          ref={materialRef}
          color={PALETTE.slab}
          emissive={accentColor}
          emissiveIntensity={0.75}
          emissiveMap={texture}
          roughness={0.55}
          metalness={0.35}
        />
      </mesh>

      {/* Arestas: no fundo escuro, é o contorno que separa dois prédios encostados. A cor vem
          do atributo de vértice (classe do arquivo), não do material — por isso `color` fica
          branco: em `vertexColors` o material MULTIPLICA, e qualquer outra cor aqui tingiria
          todas as classes de uma vez, apagando a distinção que o atributo acabou de criar. */}
      <lineSegments geometry={edges} raycast={() => null}>
        <lineBasicMaterial
          color="#ffffff"
          vertexColors
          transparent
          opacity={dimmed ? 0.25 : 0.85}
          toneMapped={false}
        />
      </lineSegments>

      <Highlight node={activeNode} tone={highlightTone} />
    </group>
  );
}
