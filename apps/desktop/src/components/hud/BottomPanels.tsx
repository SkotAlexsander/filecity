import type { City, CityLink } from '../../domain/city';
import type { SystemResource } from '../../domain/telemetry';
import { useSelection } from '../../state/selection';
import { IconBrand } from './icons';

export function SystemPanel({ resources }: { resources: SystemResource[] }) {
  return (
    <section className="hud-card hud-system">
      <h3 className="hud-card-title">RECURSOS DO SISTEMA</h3>
      <div className="hud-gauges">
        {resources.map((res) => (
          <div key={res.id} className="hud-gauge">
            <span className="hud-gauge-label">{res.label}</span>
            <span className="hud-gauge-value">{res.percent}%</span>
            <div className="hud-gauge-track">
              {/* Acima de 80% a barra vira âmbar. Mesmo critério da cidade: cor só muda quando
                  significa alguma coisa (Lei X). */}
              <i
                className="hud-gauge-fill"
                data-hot={res.percent >= 80}
                style={{ width: `${res.percent}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

interface ConnectionProps {
  link: CityLink;
  from: City;
  to: City;
}

// Card da conexão ativa. Aparece no centro-baixo só quando há tráfego — painel permanente
// mostrando "0%" ocuparia espaço nobre para dizer que nada acontece.
export function ConnectionPanel({ link, from, to }: ConnectionProps) {
  const percent = Math.round(link.transfer * 100);

  return (
    <section className="hud-card hud-connection">
      <h3 className="hud-card-title">CONEXÃO ATIVA</h3>
      <p className="hud-connection-pair">
        <span>{from.name}</span>
        <span className="hud-connection-arrow">→</span>
        <span>{to.name}</span>
      </p>
      <div className="hud-connection-meta">
        <span>TRANSFERÊNCIA</span>
        <strong>{percent}%</strong>
      </div>
      <div className="hud-gauge-track">
        <i className="hud-gauge-fill" data-hot style={{ width: `${percent}%` }} />
      </div>
    </section>
  );
}

export function ViewControls({ cities }: { cities: City[] }) {
  // `recenter` e não `clear`: sem seleção, limpar não muda estado nenhum e o botão não fazia
  // absolutamente nada — quem tivesse arrastado para o vazio ficava sem caminho de volta.
  const { selection, selectCity, recenter } = useSelection();

  // Setas percorrem as cidades em ordem fixa. Sem seleção, a primeira seta entra na primeira
  // cidade — é o caminho de teclado/clique para quem não quer caçar plataforma com o mouse.
  const currentIndex = selection ? cities.findIndex((c) => c.id === selection.cityId) : -1;

  function step(direction: number) {
    if (cities.length === 0) return;
    const next = currentIndex < 0 ? 0 : (currentIndex + direction + cities.length) % cities.length;
    selectCity(cities[next].id);
  }

  return (
    <footer className="hud-controls">
      <div className="hud-control-row">
        <button type="button" className="hud-arrow" onClick={() => step(-1)} title="Cidade anterior">
          ‹
        </button>
        <button
          type="button"
          className="hud-home"
          onClick={recenter}
          title="Voltar para a visão geral (Espaço)"
        >
          <IconBrand />
        </button>
        <button type="button" className="hud-arrow" onClick={() => step(1)} title="Próxima cidade">
          ›
        </button>
      </div>
      <p className="hud-hint">
        ARRASTE PARA MOVER · SCROLL PARA ZOOM
        <br />
        ESPAÇO = VISÃO GERAL · ESC = VOLTAR UM NÍVEL
      </p>
    </footer>
  );
}
