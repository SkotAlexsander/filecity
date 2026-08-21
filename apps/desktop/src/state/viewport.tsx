import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useFrame, useThree } from '@react-three/fiber';

/**
 * Nível de detalhe derivado do zoom da câmera.
 *
 * Existe porque os cards de projeto ajudam com 4 cidades e atrapalham com 40: ancorados no
 * mundo, eles não encolhem junto com a cena, então numa visão ampla viram uma parede de caixas
 * que cobre exatamente o que se quer ver. Acima do limiar os cards aparecem; abaixo, quem
 * carrega a identidade é o rótulo no chão, que escala com o mundo.
 */
interface ViewportValue {
  detailed: boolean;
}

/** Zoom a partir do qual uma cidade ocupa tela suficiente para o card ao lado dela informar
 *  mais do que estorvar. */
const DETAIL_ZOOM = 13;

/** Faixa morta em volta do limiar: parar a câmera em cima dele faria os cards piscarem a cada
 *  micro-ajuste do damping. */
const HYSTERESIS = 1.5;

const ValueContext = createContext<ViewportValue>({ detailed: true });
const SetterContext = createContext<(value: boolean) => void>(() => {});

export function ViewportProvider({ children }: { children: ReactNode }) {
  const [detailed, setDetailed] = useState(true);
  const set = useCallback((value: boolean) => setDetailed(value), []);
  const value = useMemo(() => ({ detailed }), [detailed]);

  return (
    <SetterContext.Provider value={set}>
      <ValueContext.Provider value={value}>{children}</ValueContext.Provider>
    </SetterContext.Provider>
  );
}

/**
 * Sonda que vive dentro do Canvas e publica o nível de detalhe.
 *
 * Fica separada do provider porque só quem está dentro do Canvas enxerga a câmera, e o HUD
 * (fora dele) também consome o valor. Só chama setState quando o limiar é cruzado — atualizar
 * estado a cada frame remontaria a árvore inteira durante o zoom.
 */
export function ViewportProbe() {
  const { camera } = useThree();
  const setDetailed = useContext(SetterContext);
  const current = useRef(true);

  useFrame(() => {
    if (!('zoom' in camera)) return;
    const zoom = camera.zoom as number;
    const next = current.current
      ? zoom > DETAIL_ZOOM - HYSTERESIS
      : zoom > DETAIL_ZOOM + HYSTERESIS;

    if (next !== current.current) {
      current.current = next;
      setDetailed(next);
    }
  });

  return null;
}

export function useViewport() {
  return useContext(ValueContext);
}
