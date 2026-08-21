import { Html } from '@react-three/drei';
import type { City } from '../../domain/city';
import { CLASSE_ROTULO } from '../../domain/classes';
import { useSelection } from '../../state/selection';
import { useSettings } from '../../state/settings';
import { useViewport } from '../../state/viewport';

interface Props {
  city: City;
  /** meia-largura da plataforma, para ancorar o card fora dos prédios */
  half: number;
}

/**
 * Card do projeto, ancorado à cidade no espaço 3D (não na tela).
 *
 * Ancorar no mundo e não em coordenada fixa de tela é o ponto: o card acompanha a plataforma
 * no pan e no zoom, então a associação card↔cidade nunca precisa de linha guia nem de
 * legenda. O preço é que dois cards podem se sobrepor em certos ângulos — aceitável porque a
 * câmera não rotaciona, então as sobreposições possíveis são conhecidas e poucas.
 */
export function CityCard({ city, half }: Props) {
  const { selection, hovered, selectCity, setHovered } = useSelection();
  const { detailed } = useViewport();
  const { settings } = useSettings();

  const isSelected = selection?.cityId === city.id;
  const isDimmed = selection !== null && !isSelected;

  // Fichas desligadas: a cidade selecionada mantém a sua, porque aí ela é o assunto e sem
  // ficha não haveria como abrir o projeto.
  if (!settings.showCards && !isSelected) return null;

  // Com algo selecionado, só o card do alvo sobrevive. Cards são instrumento de visão geral:
  // ancorados no mundo, os das cidades fora do enquadramento escorregam para as bordas da tela
  // e acabam cobrindo os painéis fixos, sem informar nada sobre o que está sendo olhado.
  if (isDimmed) return null;

  // Numa visão ampla o card não cabe ao lado da cidade sem cobrir as vizinhas. O rótulo no
  // chão continua lá — some a ficha, não a identidade. Uma cidade selecionada mantém o card
  // em qualquer zoom, porque aí ela é o assunto.
  if (!detailed && !isSelected) return null;

  return (
    <Html
      // Acima do topo do prédio mais alto: abaixo disso o card seria coberto pela cidade.
      position={[-half * 0.3, 10.5, -half * 0.3]}
      center
      zIndexRange={[20, 0]}
      style={{ pointerEvents: 'auto' }}
      // `transform` desligado de propósito: com ele o card sofre a projeção isométrica e o
      // texto sai inclinado. Sem ele, o card é DOM chapado colado numa posição do mundo.
      wrapperClass="hud-anchor"
    >
      <div
        className="hud-city-card"
        data-accent={city.accent}
        data-selected={isSelected}
        data-dimmed={isDimmed}
        onMouseEnter={() => setHovered(city.id)}
        onMouseLeave={() => setHovered(null)}
      >
        <header className="hud-city-card-head">
          PROJETO: <strong>{city.name}</strong>
        </header>
        <dl className="hud-city-card-rows">
          <div>
            <dt>STATUS</dt>
            <dd data-status={city.status}>{city.status}</dd>
          </div>
          <div>
            <dt>CLASSE</dt>
            {/* `title` carrega o porquê da inferência: a Lei II pede que dedução seja
                auditável, e "sob Program Files" explica a cor sem ocupar espaço na ficha. */}
            <dd className="hud-classe" data-classe={city.classe} title={city.motivoClasse}>
              {CLASSE_ROTULO[city.classe]}
              {city.protegido && <span className="hud-cadeado" title="protegido">🔒</span>}
            </dd>
          </div>
          <div>
            <dt>ARQUIVOS</dt>
            <dd>{city.fileCount.toLocaleString('pt-BR')}</dd>
          </div>
        </dl>
        <div className="hud-city-card-acoes">
          <button
            type="button"
            className="hud-city-card-open"
            data-hover={hovered === city.id}
            onClick={() => selectCity(city.id)}
          >
            › ABRIR
          </button>
          {/* Terminal na raiz do projeto, direto do mapa. O evento no `window` evita enfiar um
              callback através de toda a árvore do three.js até aqui — a ficha vive dentro da
              cena 3D, e o HUD que responde vive fora dela. */}
          <button
            type="button"
            className="hud-city-card-term"
            title="Terminal nesta pasta"
            onClick={() => window.dispatchEvent(
              new CustomEvent('filecity:terminal', { detail: { path: city.sourcePath } }),
            )}
          >
            {'>_'}
          </button>
        </div>
      </div>
    </Html>
  );
}
