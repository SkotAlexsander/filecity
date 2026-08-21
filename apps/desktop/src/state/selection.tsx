import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { CitySelection } from '../domain/city';

// Seleção reformulada: dois níveis apenas (cidade → prédio). O nível "pasta dentro do prédio"
// saiu junto com a Lei V antiga — pasta agora é quadra dentro da cidade, não conteúdo do prédio.

interface SelectionContextValue {
  /** null = visão geral da malha. cityId sem nodeId = cidade focada. */
  selection: CitySelection | null;
  hovered: string | null;
  /**
   * Contador que sobe a cada pedido de reenquadramento.
   *
   * Existe porque limpar a seleção NÃO bastava: quem arrastou para o vazio sem nada
   * selecionado já estava com `selection === null`, então `clear()` virava no-op, o React
   * descartava o render e a câmera nunca voltava — nem pelo ESC, nem pelo botão central.
   * O usuário ficava preso no vazio, que é exatamente o que a Lei XII proíbe. Um contador
   * sempre muda, então o pedido sempre chega.
   */
  recenterToken: number;

  selectCity: (cityId: string) => void;
  selectNode: (cityId: string, nodeId: string) => void;
  setHovered: (id: string | null) => void;
  /** ESC: sai um nível por vez (Lei XII — nunca teleportar o usuário pra lugar nenhum) */
  back: () => void;
  clear: () => void;
  /** Volta para a visão geral SEMPRE, mesmo já sem seleção. */
  recenter: () => void;
}

const SelectionContext = createContext<SelectionContextValue | null>(null);

export function SelectionProvider({ children }: { children: ReactNode }) {
  const [selection, setSelection] = useState<CitySelection | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [recenterToken, setRecenterToken] = useState(0);

  // Identidade estável em todos os callbacks. Não é micro-otimização: sem isso, qualquer
  // efeito que dependa de `clear` (como a invalidação de seleção ao trocar de mundo) roda a
  // cada render e desfaz a seleção no mesmo frame em que ela é feita. Custou um clique morto
  // no botão ABRIR até a causa aparecer.
  const selectCity = useCallback((cityId: string) => {
    setSelection({ cityId });
  }, []);

  const selectNode = useCallback((cityId: string, nodeId: string) => {
    setSelection({ cityId, nodeId });
  }, []);

  const recenter = useCallback(() => {
    setSelection(null);
    setRecenterToken((n) => n + 1);
  }, []);

  /**
   * Espelho da seleção em ref, para `back` poder LER o estado atual sem depender dele.
   *
   * Sem isto, `back` trocaria de identidade a cada seleção — e um `onKeyDown` que se
   * reassina toda vez é o mesmo tipo de instabilidade que já custou um clique morto no botão
   * ABRIR neste arquivo.
   */
  const selectionRef = useRef(selection);
  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);

  const back = useCallback(() => {
    const atual = selectionRef.current;
    if (atual?.nodeId) {
      setSelection({ cityId: atual.cityId });
      return;
    }
    if (atual) {
      setSelection(null);
      return;
    }
    // Já estava na visão geral: o ESC vira "me traga de volta", não um nada silencioso.
    // Fora de qualquer atualizador de estado — disparar um setState de dentro do updater de
    // outro não é garantido pelo React e roda duas vezes em modo estrito.
    setRecenterToken((n) => n + 1);
  }, []);

  const clear = useCallback(() => {
    setSelection(null);
  }, []);

  const value = useMemo(
    () => ({
      selection, hovered, recenterToken,
      selectCity, selectNode, setHovered, back, clear, recenter,
    }),
    [selection, hovered, recenterToken, selectCity, selectNode, back, clear, recenter],
  );

  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

export function useSelection() {
  const ctx = useContext(SelectionContext);
  if (!ctx) throw new Error('useSelection precisa de SelectionProvider');
  return ctx;
}
