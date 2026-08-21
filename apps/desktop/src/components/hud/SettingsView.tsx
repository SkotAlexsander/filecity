import { useSettings } from '../../state/settings';
import { useWorld } from '../../state/world';

interface Props {
  onClose: () => void;
}

/**
 * Configurações que MUDAM ALGUMA COISA.
 *
 * Cada opção aqui existe porque uma decisão do app foi cravada em constante e alguém vai
 * discordar dela: quanto do disco vira cidade, se o mundo anima, se a fronteira aparece. O que
 * não tem efeito não entra — chave morta em tela de ajuste ensina o usuário a não confiar na
 * tela inteira.
 */
export function SettingsView({ onClose }: Props) {
  const { settings, update, reset } = useSettings();
  const { territories, cities, fromDisk, label } = useWorld();

  return (
    <section className="hud-card hud-browse hud-settings">
      <header className="hud-browse-head">
        <h3 className="hud-card-title">CONFIGURAÇÕES</h3>
        <button type="button" className="hud-browse-close" onClick={onClose} title="Fechar">
          ✕
        </button>
      </header>

      <p className="hud-browse-summary">
        {fromDisk ? `mundo lido de ${label}` : 'mundo de exemplo'} · {cities.length} projetos
      </p>

      <div className="hud-settings-group">
        <h4>MOVIMENTO</h4>

        <label className="hud-settings-row">
          <input
            type="checkbox"
            checked={settings.reduceMotion}
            onChange={(e) => update({ reduceMotion: e.target.checked })}
          />
          <span>
            Reduzir movimento
            {/* Lei XIV: movimento é sempre desligável, e a câmera vai direto ao destino. */}
            <em>câmera vai direto ao alvo, sem viagem</em>
          </span>
        </label>

        <label className="hud-settings-row">
          <input
            type="checkbox"
            checked={settings.showPulses}
            onChange={(e) => update({ showPulses: e.target.checked })}
          />
          <span>
            Pulsos nas conexões
            <em>desligue em máquina fraca — é o efeito mais caro por frame</em>
          </span>
        </label>

        <label className="hud-settings-row">
          <input
            type="checkbox"
            checked={settings.showTraffic}
            onChange={(e) => update({ showTraffic: e.target.checked })}
          />
          <span>
            Tráfego aéreo
            <em>naves cruzando entre as cidades · 1 draw call</em>
          </span>
        </label>
      </div>

      <div className="hud-settings-group">
        <h4>MUNDO</h4>

        <label className="hud-settings-row">
          <input
            type="checkbox"
            checked={settings.showBorders}
            onChange={(e) => update({ showBorders: e.target.checked })}
          />
          <span>
            Fronteiras de volume
            <em>a linha no chão que separa um disco do outro</em>
          </span>
        </label>

        <label className="hud-settings-row">
          <input
            type="checkbox"
            checked={settings.showCards}
            onChange={(e) => update({ showCards: e.target.checked })}
          />
          <span>
            Fichas dos projetos
            <em>com muitos projetos, as fichas competem entre si</em>
          </span>
        </label>
      </div>

      <div className="hud-settings-group">
        <h4>VOLUMES A INDEXAR</h4>
        {/* Antes a varredura pegava TODO volume, sempre. Num PC com HD externo ou disco de rede
            isso é a diferença entre segundos e muitos minutos — e não havia como recusar. */}
        {territories.length === 0 && (
          <p className="hud-settings-note">
            Indexe os discos uma vez para escolher quais entram nas próximas leituras.
          </p>
        )}
        {territories.map((t) => (
          <label key={t.id} className="hud-settings-row">
            <input
              type="checkbox"
              checked={!settings.skipVolumes.includes(t.id)}
              onChange={(e) => {
                const outros = settings.skipVolumes.filter((v) => v !== t.id);
                update({ skipVolumes: e.target.checked ? outros : [...outros, t.id] });
              }}
            />
            <span>
              {t.id} {t.label !== t.id && `— ${t.label}`}
              <em>{(t.usage * 100).toFixed(0)}% em uso</em>
            </span>
          </label>
        ))}
      </div>

      <button type="button" className="hud-settings-reset" onClick={reset}>
        RESTAURAR PADRÕES
      </button>
    </section>
  );
}
