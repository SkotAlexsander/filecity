import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, InstancedMesh, Object3D, Quaternion, Vector3 } from 'three';
import type { City } from '../../domain/city';
import { PALETTE, cityAccentColor } from '../../domain/cityColors';
import { hashSeed, seededRandom } from '../../domain/random';
import { useSettings } from '../../state/settings';

/**
 * TRÁFEGO AÉREO — naves pequenas cruzando o mundo entre as cidades.
 *
 * A cidade era um diorama parado: prédios, rotas e pulsos, todos estáticos ou presos ao chão.
 * Faltava o que faz um lugar parecer habitado — algo se deslocando por conta própria, no
 * espaço vazio acima das plataformas.
 *
 * Três regras que não são estéticas:
 *
 * 1. **O tráfego é INFORMAÇÃO, não enfeite** (Lei IX). As rotas saem de cidades reais, e a
 *    quantidade de naves acompanha o tamanho do mundo. Um mundo com 3 projetos não tem
 *    movimento de metrópole.
 * 2. **Nunca compete com a leitura** (Lei III). As naves são minúsculas, voam ACIMA do prédio
 *    mais alto e não recebem clique — nunca roubam a seleção de um prédio.
 * 3. **Custa um único draw call.** InstancedMesh com uma matriz por nave. Sem isso, 40 naves
 *    seriam 40 chamadas por quadro só para dar vida ao fundo — caro demais para um detalhe.
 */

/** Teto de naves. Alto o bastante para um mundo grande parecer vivo, baixo o bastante para o
 *  custo continuar irrelevante perto da cidade em si. */
const MAX_NAVES = 40;

/** Altura de cruzeiro acima do prédio mais alto do mundo. */
const FOLGA_VERTICAL = 6;

interface Rota {
  origem: Vector3;
  destino: Vector3;
  /** altura extra do arco no meio do trajeto */
  arco: number;
  /** 0..1 — posição inicial ao longo da rota, para as naves não saírem juntas */
  fase: number;
  /** voltas por segundo */
  velocidade: number;
  escala: number;
  quente: boolean;
}

const CIMA = new Vector3(0, 1, 0);

export function Traffic({ cities }: { cities: City[] }) {
  const meshRef = useRef<InstancedMesh>(null);
  const { settings } = useSettings();
  const ligado = settings.showTraffic && !settings.reduceMotion;

  const rotas = useMemo<Rota[]>(() => {
    if (cities.length < 2) return [];

    // Semente derivada dos ids: o mesmo disco gera sempre o mesmo padrão de tráfego. Sem isso
    // o mundo mudaria de aparência a cada abertura, contrariando a mesma lei de estabilidade
    // que rege o layout (Lei VIII).
    const random = seededRandom(hashSeed(cities.map((c) => c.id).join('|')));

    const teto = cities.reduce(
      (alto, c) => Math.max(alto, c.nodes.reduce((h, n) => Math.max(h, n.height), 0)),
      0,
    );
    const cruzeiro = teto + FOLGA_VERTICAL;

    // Naves proporcionais ao mundo, com teto. Duas cidades não sustentam trinta naves sem
    // virar carrossel.
    const quantidade = Math.min(MAX_NAVES, Math.max(6, Math.round(cities.length * 1.6)));
    const saida: Rota[] = [];

    for (let i = 0; i < quantidade; i += 1) {
      const a = cities[Math.floor(random() * cities.length)];
      let b = cities[Math.floor(random() * cities.length)];
      // Origem igual ao destino daria uma nave parada tremendo no lugar.
      if (b.id === a.id) b = cities[(cities.indexOf(a) + 1) % cities.length];

      const alturaRota = cruzeiro + random() * 7;

      saida.push({
        origem: new Vector3(a.position[0], alturaRota, a.position[1]),
        destino: new Vector3(b.position[0], alturaRota + (random() - 0.5) * 4, b.position[1]),
        arco: 2 + random() * 5,
        fase: random(),
        // Trajetos longos e curtos levam tempos parecidos: a velocidade é normalizada pela
        // distância. Sem isso, as naves de rota curta ficam frenéticas e as de rota longa
        // parecem paradas.
        velocidade: 0.035 + random() * 0.05,
        escala: 0.5 + random() * 0.55,
        // Uma minoria em âmbar: variedade sem quebrar a Lei X (âmbar continua significando
        // "em movimento/atenção", que é o que uma nave em rota é).
        quente: random() < 0.25,
      });
    }

    return saida;
  }, [cities]);

  const auxiliar = useMemo(() => new Object3D(), []);
  const ponto = useMemo(() => new Vector3(), []);
  const anterior = useMemo(() => new Vector3(), []);
  const direcao = useMemo(() => new Vector3(), []);
  const giro = useMemo(() => new Quaternion(), []);

  useFrame((state) => {
    const mesh = meshRef.current;
    if (!mesh || rotas.length === 0 || !ligado) return;

    const tempo = state.clock.elapsedTime;

    for (let i = 0; i < rotas.length; i += 1) {
      const rota = rotas[i];
      // Vai e volta em vez de teletransportar do fim para o começo: uma nave que some numa
      // ponta e reaparece na outra denuncia que é um laço.
      const bruto = (tempo * rota.velocidade + rota.fase) % 2;
      const t = bruto > 1 ? 2 - bruto : bruto;

      posicionar(rota, t, ponto);
      // Amostra um instante antes para saber PARA ONDE a nave aponta. Nave sempre alinhada ao
      // eixo do mundo parece um cubo deslizando; alinhada ao movimento, parece voar.
      posicionar(rota, Math.max(0, Math.min(1, t + (bruto > 1 ? -0.01 : 0.01))), anterior);

      direcao.subVectors(anterior, ponto);
      if (direcao.lengthSq() > 1e-6) {
        direcao.normalize();
        giro.setFromUnitVectors(CIMA, direcao);
        auxiliar.quaternion.copy(giro);
      }

      auxiliar.position.copy(ponto);
      auxiliar.scale.setScalar(rota.escala);
      auxiliar.updateMatrix();
      mesh.setMatrixAt(i, auxiliar.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
  });

  // Cores por instância definidas uma vez: trocar cor por quadro exigiria reenviar o buffer
  // inteiro à GPU para um dado que nunca muda.
  const cores = useMemo(() => {
    const buffer = new Float32Array(Math.max(rotas.length, 1) * 3);
    const cor = new Color();
    rotas.forEach((rota, i) => {
      cor.set(rota.quente ? cityAccentColor('amber') : PALETTE.white);
      buffer[i * 3] = cor.r;
      buffer[i * 3 + 1] = cor.g;
      buffer[i * 3 + 2] = cor.b;
    });
    return buffer;
  }, [rotas]);

  if (rotas.length === 0 || !ligado) return null;

  return (
    <instancedMesh
      ref={meshRef}
      // `key` amarrado à contagem: InstancedMesh tem contagem fixa na criação, e reusar a
      // instância com um número diferente de rotas deixaria naves órfãs na matriz antiga.
      key={rotas.length}
      args={[undefined, undefined, rotas.length]}
      frustumCulled={false}
      // Lei III: o tráfego nunca rouba a seleção de um prédio.
      raycast={() => null}
    >
      {/* Cone alongado: tem frente e traseira, então a rotação pelo vetor de movimento lê como
          direção de voo. Uma esfera giraria sem que ninguém percebesse. */}
      <coneGeometry args={[0.16, 0.62, 4]} />
      <meshStandardMaterial
        vertexColors
        emissive={PALETTE.white}
        emissiveIntensity={2.2}
        toneMapped={false}
      />
      <instancedBufferAttribute
        attach="instanceColor"
        args={[cores, 3]}
      />
    </instancedMesh>
  );
}

/** Posição ao longo da rota, com arco parabólico de subida e descida. */
function posicionar(rota: Rota, t: number, destino: Vector3): Vector3 {
  destino.lerpVectors(rota.origem, rota.destino, t);
  // sen(πt) é zero nas pontas e máximo no meio: a nave sobe ao decolar e desce ao chegar, em
  // vez de deslizar numa altura fixa como um trilho.
  destino.y += Math.sin(t * Math.PI) * rota.arco;
  return destino;
}

