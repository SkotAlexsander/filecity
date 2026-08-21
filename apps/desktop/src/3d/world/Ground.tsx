import { forwardRef, useMemo, useRef } from 'react';
import { Grid } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  type Fog,
  type Mesh,
  type OrthographicCamera,
  type Points,
  type ShaderMaterial,
} from 'three';
import { PALETTE } from '../../domain/cityColors';

const EXTENT = 130;
const MOTE_COUNT = 900;

/** Poeira luminosa suspensa. Não representa dado nenhum — é atmosfera. Existe porque o vazio
 *  entre as cidades, sem nada, mata a sensação de profundidade no isométrico ortográfico:
 *  sem paralaxe de perspectiva, essas partículas são a única pista de que há espaço ali. */
const Motes = forwardRef<Points>(function Motes(_props, ref) {
  const geometry = useMemo(() => {
    const positions = new Float32Array(MOTE_COUNT * 3);
    let seed = 20260820;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    for (let i = 0; i < MOTE_COUNT; i += 1) {
      positions[i * 3] = (rand() - 0.5) * EXTENT;
      // Enviesado pra baixo: névoa rente ao chão, não neve.
      positions[i * 3 + 1] = rand() * rand() * 14;
      positions[i * 3 + 2] = (rand() - 0.5) * EXTENT;
    }

    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    return geo;
  }, []);

  return (
    <points ref={ref} geometry={geometry}>
      <pointsMaterial
        size={0.12}
        color={PALETTE.gridHot}
        transparent
        opacity={0.55}
        sizeAttenuation
        blending={AdditiveBlending}
        depthWrite={false}
        toneMapped={false}
      />
    </points>
  );
});

/** Distância do chão até a câmera (mesma constante do IsoRig). */
const CAMERA_DISTANCE = 90;

/**
 * A vista isométrica achata o chão: um raio de N pixels na tela cobre mais que N unidades de
 * mundo ao longo da direção da câmera. Com elevação de 35,26°, o alongamento é 1/sen(35,26°) ≈ 1,73.
 */
const ISO_STRETCH = 1.73;

/** Pisos — o visual de perto não pode ficar refém do cálculo. */
const MIN_FADE = 95;
const MIN_FOG_FAR = 190;

/** Célula da malha na vista de perto, em unidades de mundo. */
const CELULA_BASE = 2;
/** Tamanho que uma célula deve ter na TELA. Abaixo disso a malha vira ruído; muito acima,
 *  o chão perde a textura de circuito. */
const ALVO_CELULA_PX = 26;

// O chão é uma malha de circuito, não terreno. A cidade flutua sobre ele.
export function Ground() {
  const gridRef = useRef<Mesh>(null);
  const motesRef = useRef<Points>(null);
  const { camera, size, scene } = useThree();

  /**
   * O CHÃO ACOMPANHA O ZOOM.
   *
   * O desvanecimento da malha era fixo em 95 unidades e a névoa morria em 190 — números
   * escolhidos para a vista de perto. Ao afastar o zoom, a tela passa a mostrar 500+ unidades
   * de mundo, e o chão virava uma ilha pequena no meio do vazio preto: parecia que o cenário
   * tinha acabado. Os dois limites agora saem da ÁREA VISÍVEL, não de constante.
   */
  useFrame(() => {
    const zoom = 'zoom' in camera ? (camera as OrthographicCamera).zoom : 1;
    // Meia-diagonal da tela convertida em unidades de mundo, esticada pelo ângulo isométrico:
    // é o raio que precisa estar coberto para não sobrar canto vazio.
    const raioVisivel =
      (Math.hypot(size.width, size.height) / 2 / Math.max(zoom, 0.01)) * ISO_STRETCH;

    const grid = gridRef.current;
    if (grid) {
      const material = grid.material as ShaderMaterial;
      // 1,25 para o desvanecimento terminar ALÉM do canto da tela — parando em cima do canto,
      // a borda do fade viraria uma linha visível atravessando a imagem.
      material.uniforms.fadeDistance.value = Math.max(MIN_FADE, raioVisivel * 1.25);

      /**
       * A célula da malha acompanha o zoom, em POTÊNCIAS DE DOIS.
       *
       * Com célula fixa de 2 unidades, afastar o zoom espremia as linhas para 4 px e o chão
       * virava um tecido cintilante — ruído, não superfície (Lei III). Escalar a célula mantém
       * a densidade na tela constante; escalar em degraus de 2× (e não continuamente) evita
       * que a malha "respire" durante o zoom, que denunciaria o truque. É o mesmo princípio
       * dos níveis de zoom de um mapa.
       */
      const desejado = ALVO_CELULA_PX / Math.max(zoom, 0.01);
      const degrau = Math.pow(2, Math.max(0, Math.round(Math.log2(desejado / CELULA_BASE))));
      material.uniforms.cellSize.value = CELULA_BASE * degrau;
      material.uniforms.sectionSize.value = CELULA_BASE * degrau * 5;
    }

    if (scene.fog && 'far' in scene.fog) {
      const fog = scene.fog as Fog;
      const far = Math.max(MIN_FOG_FAR, CAMERA_DISTANCE + raioVisivel * 1.7);
      fog.far = far;
      // Mantém a proporção original (70/190): a atmosfera continua com a mesma "espessura"
      // relativa em qualquer zoom, em vez de sumir de perto ou virar parede de longe.
      fog.near = far * 0.37;
    }

    // A poeira é atmosfera sem dado: pode acompanhar a vista. Presa a uma caixa fixa, ela
    // virava um borrão no centro quando o mundo era visto de longe.
    const motes = motesRef.current;
    if (motes) {
      const escala = Math.max(1, (raioVisivel * 2) / EXTENT);
      motes.scale.set(escala, 1, escala);
      motes.position.set(camera.position.x - CAMERA_DISTANCE * 0.577, 0, camera.position.z - CAMERA_DISTANCE * 0.577);
    }
  });

  return (
    <group>
      <Grid
        ref={gridRef}
        args={[EXTENT, EXTENT]}
        position={[0, 0, 0]}
        cellSize={2}
        cellThickness={0.6}
        cellColor={PALETTE.grid}
        sectionSize={10}
        sectionThickness={1.2}
        sectionColor={PALETTE.gridHot}
        // Valor inicial; o useFrame acima o ajusta ao zoom a cada quadro.
        fadeDistance={MIN_FADE}
        fadeStrength={1.4}
        infiniteGrid
        followCamera={false}
      />
      <Motes ref={motesRef} />
    </group>
  );
}
