import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export interface Settings {
  /** Lei XIV: movimento é sempre desligável. Câmera vai direto ao alvo. */
  reduceMotion: boolean;
  showPulses: boolean;
  /** naves cruzando o mundo entre as cidades */
  showTraffic: boolean;
  showBorders: boolean;
  showCards: boolean;
  /** ids de volume que a indexação deve pular (ex.: HD externo lento) */
  skipVolumes: string[];
}

const PADRAO: Settings = {
  reduceMotion: false,
  showPulses: true,
  showTraffic: true,
  showBorders: true,
  showCards: true,
  skipVolumes: [],
};

const CHAVE = 'filecity:settings';

interface SettingsContextValue {
  settings: Settings;
  update: (partial: Partial<Settings>) => void;
  reset: () => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

/** Lê a preferência do sistema uma vez. Quem já pediu menos movimento no Windows não deveria
 *  precisar pedir de novo aqui (Lei XIV). */
function inicial(): Settings {
  const base = { ...PADRAO };

  if (typeof window !== 'undefined') {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      base.reduceMotion = true;
    }
    try {
      const salvo = window.localStorage.getItem(CHAVE);
      // Mescla em vez de substituir: uma versão futura que acrescente uma chave não pode
      // quebrar ao ler o formato antigo gravado em disco.
      if (salvo) return { ...base, ...(JSON.parse(salvo) as Partial<Settings>) };
    } catch {
      // localStorage indisponível ou JSON corrompido: cair no padrão é melhor que travar a
      // abertura do app por causa de uma preferência.
    }
  }

  return base;
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(inicial);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAVE, JSON.stringify(settings));
    } catch {
      // Preferência que não persiste ainda vale para esta sessão.
    }
  }, [settings]);

  const update = useCallback((partial: Partial<Settings>) => {
    setSettings((atual) => ({ ...atual, ...partial }));
  }, []);

  const reset = useCallback(() => setSettings({ ...PADRAO }), []);

  const value = useMemo(() => ({ settings, update, reset }), [settings, update, reset]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings precisa de SettingsProvider');
  return ctx;
}
