import { useCallback, useEffect, useMemo, useRef } from 'react';
import { MapControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import type { MapControls as MapControlsImpl } from 'three-stdlib';
import type { City } from '../../domain/city';
import type { TerritoryBounds } from '../../domain/layout';
import { smoothFactor } from '../../domain/random';
import { useSelection } from '../../state/selection';
import { useSettings } from '../../state/settings';

/**
 * Direção isométrica verdadeira: (1,1,1) normalizado dá elevação de 35.26° e azimute de 45°.
 * É o ângulo em que as três faces de um cubo aparecem com a mesma área — o que faz prédios de
 * alturas diferentes serem comparáveis a olho. Qualquer outro ângulo introduz um viés de
 * leitura (Lei IV: altura tem que significar peso estrutural, e isso só vale se for legível).
 */
const ISO_DIR = new Vector3(1, 1, 1).normalize();
const CAMERA_DISTANCE = 90;

/** Eixos da TELA expressos em coordenadas de mundo, para a direção isométrica acima.
 *  Como a câmera não gira, são constantes — dá para projetar qualquer ponto com dois produtos
 *  escalares, sem tocar em matriz de câmera. */
const SCREEN_RIGHT = new Vector3(-1, 0, 1).normalize();
const SCREEN_UP = new Vector3(-1, 2, -1).normalize();

/** Margem em volta do mundo dentro da área livre. */
const FIT_MARGIN = 0.9;

/**
 * Faixas de tela ocupadas pelo HUD, em pixels. O mundo é enquadrado no retângulo que sobra, não
 * na janela inteira: centralizar na janela empurra as cidades das pontas para debaixo da barra
 * de busca e da coluna de painéis, que é onde elas ficam permanentemente escondidas.
 *
 * O topo reserva mais que a própria barra porque o card de projeto sobe além da âncora dele.
 */
const INSET = { top: 165, bottom: 120, left: 195, right: 260 };

const CITY_ZOOM = 26;
const NODE_ZOOM = 42;

/**
 * Calcula alvo e zoom que enquadram todas as cidades.
 *
 * Zoom fixo só funciona enquanto a contagem de projetos é conhecida. Com indexação real ela é
 * o que for — 3 projetos ou 40 — e um valor cravado ou deixa o mundo minúsculo no centro da
 * tela ou joga metade dele para fora. O enquadramento tem que sair dos dados.
 */
function fitWorld(
  cities: City[],
  bounds: TerritoryBounds[],
  width: number,
  height: number,
) {
  if (cities.length === 0) {
    return { target: new Vector3(0, 3.5, 0), zoom: 15, span: 30 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const probe = new Vector3();

  const absorver = (x: number, y: number, z: number) => {
    probe.set(x, y, z);
    const sx = probe.dot(SCREEN_RIGHT);
    const sy = probe.dot(SCREEN_UP);
    if (sx < minX) minX = sx;
    if (sx > maxX) maxX = sx;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  };

  for (const city of cities) {
    const [cx, cz] = city.position;
    const r = city.radius;
    const tallest = city.nodes.reduce((h, n) => Math.max(h, n.height), 0);

    // Quatro cantos da plataforma no chão, mais o topo do prédio mais alto: é o envelope real
    // que precisa caber. Usar só o centro cortaria as bordas das cidades das pontas.
    absorver(cx - r, 0, cz - r);
    absorver(cx + r, 0, cz - r);
    absorver(cx - r, 0, cz + r);
    absorver(cx + r, 0, cz + r);
    absorver(cx, tallest, cz);
  }

  // As FRONTEIRAS também entram. Elas são desenhadas com folga além da última cidade do
  // volume, então enquadrar só pelas cidades deixava a linha do território estourar para fora
  // da tela — o mapa parecia cortado sem que nenhuma cidade estivesse de fato faltando.
  for (const b of bounds) {
    absorver(b.center[0] - b.half[0], 0, b.center[1] - b.half[1]);
    absorver(b.center[0] + b.half[0], 0, b.center[1] - b.half[1]);
    absorver(b.center[0] - b.half[0], 0, b.center[1] + b.half[1]);
    absorver(b.center[0] + b.half[0], 0, b.center[1] + b.half[1]);
  }

  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);

  // Área útil: o que sobra depois do HUD. Piso generoso para janelas pequenas, onde as faixas
  // reservadas comeriam a tela inteira e o zoom iria a zero.
  const freeWidth = Math.max(width - INSET.left - INSET.right, width * 0.35);
  const freeHeight = Math.max(height - INSET.top - INSET.bottom, height * 0.35);
  const zoom = Math.min(freeWidth / spanX, freeHeight / spanY) * FIT_MARGIN;

  // Reconstrói o ponto de mundo cuja projeção cai no centro da ÁREA LIVRE. A componente ao
  // longo da direção da câmera é irrelevante em projeção ortográfica, então pode ser zero.
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  // Deslocamento entre o centro da janela e o centro da área livre, convertido para unidades
  // de mundo pelo zoom recém-calculado.
  const shiftX = (INSET.left - INSET.right) / 2 / zoom;
  const shiftY = (INSET.bottom - INSET.top) / 2 / zoom;

  const target = new Vector3()
    .addScaledVector(SCREEN_RIGHT, cx - shiftX)
    .addScaledVector(SCREEN_UP, cy - shiftY);

  // Raio aproximado do mundo em unidades de mundo, para a cerca de panorâmica saber até onde
  // faz sentido deixar o usuário se afastar.
  const span = Math.max(spanX, spanY) / 2;

  return { target, zoom, span };
}

interface Props {
  cities: City[];
  bounds: TerritoryBounds[];
}

// A câmera NÃO rotaciona. É decisão de produto, não limitação: o valor da cidade é a memória
// espacial — "meu projeto Nexus fica no canto superior direito". Órbita livre destrói isso a
// cada arraste. Arrastar move a cidade, scroll aproxima. Nada mais.
const MIN_ZOOM = 2;
const MAX_ZOOM = 90;

/** Quantos "raios de mundo" o usuário pode se afastar antes de ser segurado. Generoso: limitar
 *  cedo demais faz o mapa parecer preso; não limitar deixa o usuário sozinho no vazio. */
const PAN_SLACK = 1.6;

export function IsoRig({ cities, bounds }: Props) {
  const { camera, size } = useThree();
  const controlsRef = useRef<MapControlsImpl>(null);
  const { selection, recenterToken, back } = useSelection();
  const { settings: { reduceMotion } } = useSettings();

  const flying = useRef(false);
  const targetLook = useRef(new Vector3());
  const targetZoom = useRef(15);
  /** true depois que o usuário arrasta/zooma por conta própria. Enquanto for true, o mundo
   *  crescendo durante a indexação NÃO puxa a câmera de volta. */
  const userMoved = useRef(false);

  // Reenquadra quando o mundo muda ou a janela é redimensionada — um mundo que cabia na tela
  // larga não cabe na estreita.
  const overview = useMemo(
    () => fitWorld(cities, bounds, size.width, size.height),
    [cities, bounds, size.width, size.height],
  );

  /**
   * ⚠️ PRECISA de identidade estável — não troque por função inline.
   *
   * O `MapControls` do drei tem um efeito cujas dependências incluem `onStart`/`onChange`, e
   * esse efeito faz `controls.dispose()` na limpeza. Com uma seta inline, a identidade muda a
   * cada render, o efeito roda de novo e os controles são DESCONECTADOS no meio da interação —
   * o `pointermove` registrado no `pointerdown` some junto, e o arraste morre no primeiro
   * movimento. O sintoma era a câmera simplesmente não responder a arrastar nem a rolar, sem
   * nenhum erro no console.
   */
  const aoIniciarInteracao = useCallback(() => {
    // Lei XIV: qualquer arraste manual interrompe a viagem na hora. O usuário sempre ganha.
    flying.current = false;
    userMoved.current = true;
  }, []);

  const goOverview = useCallback(() => {
    targetLook.current.copy(overview.target);
    // Preso à faixa dos controles: `fitWorld` pode pedir menos que `minZoom` num mundo enorme,
    // e aí o alvo é inalcançável — a câmera puxava para baixo, o MapControls prendia em
    // minZoom, e "chegou ao destino" nunca acontecia. `flying` ficava true para sempre e o
    // usuário PERDIA o controle do mouse, porque o quadro seguinte reescrevia a posição.
    targetZoom.current = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, overview.zoom));
    flying.current = true;
  }, [overview]);

  // `goOverview` em ref para o efeito abaixo poder chamá-lo SEM tê-lo como dependência.
  const goOverviewRef = useRef(goOverview);
  useEffect(() => {
    goOverviewRef.current = goOverview;
  }, [goOverview]);

  /**
   * Pedido EXPLÍCITO de reenquadrar (ESC na visão geral, botão central, tecla Espaço).
   *
   * Depende só do contador. Ter `goOverview` como dependência parecia inofensivo e não era:
   * a identidade dele muda quando a janela é redimensionada ou o mundo cresce, então
   * qualquer resize durante a indexação re-executava este efeito, zerava `userMoved` e
   * arrancava a câmera da mão de quem estava navegando.
   */
  useEffect(() => {
    userMoved.current = false;
    goOverviewRef.current();
  }, [recenterToken]);

  useEffect(() => {
    if (!selection) {
      // Sem seleção, só reenquadra automaticamente enquanto o usuário não assumiu o controle.
      // Sem esta guarda a câmera BRIGA com o usuário durante a indexação: cada lote de
      // arquivos reconstrói o mundo, e o reenquadramento arrancava o mapa da mão dele.
      if (!userMoved.current) goOverview();
      return;
    }

    const city = cities.find((c) => c.id === selection.cityId);
    if (!city) return;

    // Selecionar é um pedido explícito: sempre voa, mesmo que o usuário tenha panorâmicado.
    userMoved.current = false;

    if (selection.nodeId) {
      const node = city.nodes.find((n) => n.id === selection.nodeId);
      if (node) {
        targetLook.current.set(
          city.position[0] + node.offset[0],
          node.height / 2,
          city.position[1] + node.offset[1],
        );
        targetZoom.current = NODE_ZOOM;
        flying.current = true;
        return;
      }
    }

    targetLook.current.set(city.position[0], 0, city.position[1]);
    targetZoom.current = CITY_ZOOM;
    flying.current = true;
  }, [selection, cities, goOverview]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // Ignora quando o foco está num campo: ESC dentro de uma busca deve fechar a busca, e
      // Espaço tem que virar espaço no texto — não comando de câmera.
      const alvo = e.target as HTMLElement | null;
      if (alvo && /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName)) return;

      // Lei XII: ESC sai um nível por vez (prédio → cidade → malha), nunca teleporta.
      if (e.key === 'Escape') return back();

      // doc 04 pede Espaço = visão geral. Estava documentado e não existia.
      if (e.code === 'Space') {
        e.preventDefault();
        userMoved.current = false;
        goOverview();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [back, goOverview]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    if (flying.current) {
      // Decaimento exponencial, não `delta * taxa`.
      //
      // A forma antiga fazia a velocidade da transição depender da taxa de quadros: a mesma
      // viagem ficava lenta a 30 Hz e brusca a 144 Hz, e um quadro longo podia passar do alvo.
      // Lei XIV: com movimento reduzido a câmera CHEGA, não viaja.
      const t = reduceMotion ? 1 : smoothFactor(4.5, delta);
      controls.target.lerp(targetLook.current, t);

      if ('zoom' in camera) {
        camera.zoom += (targetZoom.current - camera.zoom) * t;
        camera.updateProjectionMatrix();
      }

      const chegou =
        controls.target.distanceTo(targetLook.current) < 0.05 &&
        Math.abs(('zoom' in camera ? camera.zoom : 0) - targetZoom.current) < 0.2;
      if (chegou) flying.current = false;
    } else if (userMoved.current) {
      // Cerca elástica (Lei XII: o usuário nunca deve se perder).
      //
      // Sem limite, arrastar para o vazio tirava toda referência da tela — e o caminho de
      // volta dependia de um botão que era no-op. O limite puxa de volta em vez de travar:
      // travar dá sensação de interface quebrada, puxar comunica "não há mais nada aqui".
      const limite = Math.max(overview.span, 20) * PAN_SLACK;
      const centro = overview.target;
      const dx = controls.target.x - centro.x;
      const dz = controls.target.z - centro.z;
      const distancia = Math.hypot(dx, dz);

      if (distancia > limite) {
        const puxao = smoothFactor(3, delta);
        const escala = limite / distancia;
        controls.target.x += (centro.x + dx * escala - controls.target.x) * puxao;
        controls.target.z += (centro.z + dz * escala - controls.target.z) * puxao;
      }
    }

    // A câmera nunca "voa" livre: é sempre reancorada como alvo + direção isométrica fixa.
    // Todo quadro, inclusive durante o pan manual — sem isso o MapControls escorrega o ângulo
    // aos poucos e a maquete "entorta" ao longo da sessão.
    //
    // Sem `controls.update()` aqui de propósito: o drei já chama update() uma vez por quadro
    // (prioridade -1, antes deste callback). Chamar de novo aplicaria o amortecimento duas
    // vezes por quadro e deixaria o arraste com um freio que ninguém pediu.
    camera.position.copy(controls.target).addScaledVector(ISO_DIR, CAMERA_DISTANCE);
  });

  return (
    <MapControls
      ref={controlsRef}
      enableRotate={false}
      enableDamping
      dampingFactor={0.1}
      screenSpacePanning={false}
      minZoom={MIN_ZOOM}
      maxZoom={MAX_ZOOM}
      onStart={aoIniciarInteracao}
    />
  );
}
