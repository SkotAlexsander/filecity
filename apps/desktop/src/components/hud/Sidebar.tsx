import type { ReactNode } from 'react';
import {
  IconChart,
  IconCity,
  IconFile,
  IconFolder,
  IconLink,
  IconSettings,
  IconSkill,
} from './icons';

export type ViewId = 'cidade' | 'projetos' | 'arquivos' | 'skills' | 'conexoes' | 'analises' | 'config';

interface Props {
  active: ViewId;
  onChange: (view: ViewId) => void;
}

const ITEMS: Array<{ id: ViewId; label: string; icon: ReactNode }> = [
  { id: 'cidade', label: 'CIDADE', icon: <IconCity /> },
  { id: 'projetos', label: 'PROJETOS', icon: <IconFolder /> },
  { id: 'arquivos', label: 'ARQUIVOS', icon: <IconFile /> },
  { id: 'skills', label: 'SKILLS', icon: <IconSkill /> },
  { id: 'conexoes', label: 'CONEXÕES', icon: <IconLink /> },
  { id: 'analises', label: 'ANÁLISES', icon: <IconChart /> },
  { id: 'config', label: 'CONFIGURAÇÕES', icon: <IconSettings /> },
];

/**
 * Todos os itens navegam.
 *
 * Antes só CIDADE tinha tela e os outros seis ficavam desabilitados com "em breve". Um menu em
 * que 6 de 7 itens não fazem nada não é navegação, é maquete — e ensina o usuário a não clicar.
 * Agora cada um abre um recorte do mesmo mundo já indexado (ver BrowseView/SettingsView):
 * nenhuma tela consulta o disco de novo.
 *
 * Clicar no item ativo volta para a CIDADE — o mesmo botão que abre fecha, sem obrigar a mira
 * no ✕.
 */
export function Sidebar({ active, onChange }: Props) {
  return (
    <nav className="hud-sidebar" aria-label="Navegação principal">
      {ITEMS.map((item) => {
        const ativo = item.id === active;
        return (
          <button
            key={item.id}
            type="button"
            className="hud-nav-item"
            data-active={ativo}
            aria-current={ativo ? 'page' : undefined}
            title={item.label}
            onClick={() => onChange(ativo && item.id !== 'cidade' ? 'cidade' : item.id)}
          >
            <span className="hud-nav-icon">{item.icon}</span>
            <span className="hud-nav-label">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
