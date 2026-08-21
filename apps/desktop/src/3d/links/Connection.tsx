import { useMemo, useRef } from 'react';
import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { Vector3, type Mesh } from 'three';
import type { City, CityLink } from '../../domain/city';
import { PALETTE, cityAccentColor } from '../../domain/cityColors';
import { useSettings } from '../../state/settings';
import { buildLinkPath, pathLengths, samplePath } from './linkPath';

interface Props {
  link: CityLink;
  from: City;
  to: City;
  dimmed: boolean;
}

/** Quantos pulsos viajam simultaneamente numa conexão ativa. Mais que isso vira esteira
 *  contínua e perde a leitura de "pacote individual em trânsito". */
const PULSES = 3;
const PULSE_SPEED = 0.22;

// Conexão entre projetos: dependência, import ou fluxo de trabalho. A rota sempre existe; o
// que muda com o estado é se há tráfego. Conexão ociosa vira tracejado apagado em vez de
// sumir — a topologia do trabalho tem que continuar legível mesmo parada (Lei II).
export function Connection({ link, from, to, dimmed }: Props) {
  const pulseRefs = useRef<Array<Mesh | null>>([]);
  const cursor = useMemo(() => new Vector3(), []);

  const points = useMemo(() => buildLinkPath(from, to), [from, to]);
  const metrics = useMemo(() => pathLengths(points), [points]);
  const tuples = useMemo(
    () => points.map((p) => [p.x, p.y, p.z] as [number, number, number]),
    [points],
  );

  const { settings } = useSettings();
  // Pulso é o único elemento que roda por frame nesta cena. Desligá-lo (ou pedir menos
  // movimento) devolve os frames inteiros — o resto do mundo é estático.
  const pulsing = settings.showPulses && !settings.reduceMotion;
  const isActive = link.state === 'ACTIVE';
  /**
   * Estrada de vizinhança é INFERIDA por nós (mesma pasta-mãe); dependência foi DECLARADA
   * pelo projeto. Lei II manda que as duas sejam distinguíveis — a estrada é um traço fino e
   * apagado, sem halo e sem pulso: existe, liga, e não afirma tráfego que ninguém mediu.
   */
  const vizinhanca = link.kind === 'neighbor';
  // A conexão herda o acento do destino: o olho segue a cor pra onde o trabalho está indo.
  const color = cityAccentColor(to.accent === 'amber' || from.accent === 'amber' ? 'amber' : 'cyan');

  useFrame((state) => {
    if (!isActive || !pulsing) return;
    const elapsed = state.clock.elapsedTime;

    for (let i = 0; i < PULSES; i += 1) {
      const mesh = pulseRefs.current[i];
      if (!mesh) continue;
      // Fase deslocada por índice: os pulsos saem espaçados em vez de empilhados.
      const t = (elapsed * PULSE_SPEED + i / PULSES) % 1;
      samplePath(points, metrics.segments, metrics.total, t, cursor);
      mesh.position.copy(cursor);
      // Encolhe nas pontas — o pacote "entra" e "sai" da cidade em vez de aparecer do nada.
      const fade = Math.sin(t * Math.PI);
      const scale = 0.35 + fade * 0.65;
      mesh.scale.setScalar(scale);
    }
  });

  return (
    <group>
      {/* Trilho da rota. Tracejado quando ociosa: mesma topologia, tráfego zero. */}
      <Line
        points={tuples}
        color={vizinhanca ? PALETTE.white : color}
        lineWidth={vizinhanca ? 1.3 : isActive ? 2.4 : 1.2}
        dashed={!isActive && !vizinhanca}
        dashSize={0.6}
        gapSize={0.5}
        transparent
        opacity={
          dimmed
            ? vizinhanca ? 0.08 : 0.15
            : vizinhanca ? 0.38 : isActive ? 0.95 : 0.4
        }
      />

      {/* Segundo traço mais largo e translúcido: halo barato, sem custo de postprocessing
          extra. Dá a impressão de luz derramando no chão em volta da rota. */}
      {isActive && !vizinhanca && (
        <Line
          points={tuples}
          color={color}
          lineWidth={7}
          transparent
          opacity={dimmed ? 0.04 : 0.12}
        />
      )}

      {isActive && pulsing &&
        Array.from({ length: PULSES }, (_, i) => (
          <mesh
            key={i}
            ref={(mesh) => {
              pulseRefs.current[i] = mesh;
            }}
          >
            <boxGeometry args={[0.42, 0.12, 0.42]} />
            <meshStandardMaterial
              color={PALETTE.white}
              emissive={color}
              emissiveIntensity={dimmed ? 0.6 : 3.5}
              toneMapped={false}
            />
          </mesh>
        ))}
    </group>
  );
}
