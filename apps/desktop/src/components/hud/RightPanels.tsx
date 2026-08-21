import { useState } from 'react';
import type { City } from '../../domain/city';
import {
  type Classe,
  CLASSE_EXPLICACAO,
  CLASSE_ROTULO,
  ORDEM_CLASSES,
} from '../../domain/classes';
import { type ActivityEvent, formatAgo } from '../../domain/telemetry';
import { useSelection } from '../../state/selection';
import { IconFile, IconLink, IconRefresh, IconSkill } from './icons';

const KIND_ICON = {
  file: <IconFile />,
  update: <IconRefresh />,
  skill: <IconSkill />,
  link: <IconLink />,
};

/** Quantos eventos o feed mostra recolhido. Expandido, mostra tudo que foi derivado. */
const FEED_CURTO = 5;

export function ActivityPanel({ events }: { events: ActivityEvent[] }) {
  const { selectCity } = useSelection();
  const [tudo, setTudo] = useState(false);

  const visiveis = tudo ? events : events.slice(0, FEED_CURTO);
  const escondidos = events.length - visiveis.length;

  return (
    <section className="hud-card hud-activity" data-expandido={tudo}>
      <h3 className="hud-card-title">ATIVIDADE RECENTE</h3>
      <ul className="hud-feed">
        {visiveis.map((event) => (
          <li key={event.id}>
            {/* Cada evento é clicável e voa a câmera até a cidade. Um feed que não leva a
                lugar nenhum é decoração; este é a principal forma de navegar por tempo em vez
                de por espaço. */}
            <button type="button" onClick={() => selectCity(event.cityId)}>
              <span className="hud-feed-icon">{KIND_ICON[event.kind]}</span>
              <span className="hud-feed-text">
                <span className="hud-feed-label">{event.label}</span>
                <span className="hud-feed-time">{formatAgo(event.minutesAgo)}</span>
              </span>
            </button>
          </li>
        ))}
        {visiveis.length === 0 && (
          <li className="hud-feed-vazio">nada com data recente no índice</li>
        )}
      </ul>

      {/* Era um botão `disabled` — presença sem função, que é pior que ausência: ele promete
          uma tela que não existe. Agora ele expande o feed, e some quando não há o que expandir
          em vez de ficar ali desabilitado dizendo que existe mais. */}
      {(escondidos > 0 || tudo) && (
        <button type="button" className="hud-button" onClick={() => setTudo((v) => !v)}>
          {tudo ? 'MOSTRAR MENOS' : `VER TODAS (${events.length})`}
        </button>
      )}
    </section>
  );
}

const MAX_ROWS = 8;

/**
 * ONDE ESTÁ O TRABALHO — ranking de atividade por projeto.
 *
 * Chamava-se "FLUXO DE DADOS" e mostrava "10400 MB/s". Nunca foi medição de I/O: `dataRate` é,
 * e sempre foi, uma soma de recência ponderada — o próprio comentário em `indexing.ts` diz
 * isso. A unidade era invenção, e uma unidade inventada é pior que nenhuma, porque convida a
 * comparar com a velocidade real do disco.
 *
 * O que sobrou é o que sempre foi verdade: a ORDEM e a barra relativa. Elas respondem "qual
 * projeto está mais quente" sem afirmar bytes por segundo que ninguém mediu.
 */
export function DataFlowPanel({ cities }: { cities: City[] }) {
  const { selectCity, setHovered } = useSelection();
  const ranked = [...cities].sort((a, b) => b.dataRate - a.dataRate);
  const peak = Math.max(...ranked.map((c) => c.dataRate), 1);
  // Teto de linhas: com 40 projetos indexados a lista transbordaria a tela, e as últimas
  // posições de um ranking de vazão não informam nada. O resto vira uma contagem.
  const ordered = ranked.slice(0, MAX_ROWS);
  const hidden = ranked.length - ordered.length;

  return (
    <section className="hud-card">
      <h3 className="hud-card-title">ONDE ESTÁ O TRABALHO</h3>
      <ul className="hud-flow">
        {ordered.map((city) => (
          <li key={city.id}>
            <button
              type="button"
              onClick={() => selectCity(city.id)}
              onMouseEnter={() => setHovered(city.id)}
              onMouseLeave={() => setHovered(null)}
              title={`${city.fileCount.toLocaleString('pt-BR')} arquivos · ${
                city.modifiedAt
                  ? `mexido ${formatAgo(Math.max(1, Math.round(
                      (Date.now() - Date.parse(city.modifiedAt)) / 60_000)))}`
                  : 'sem data legível'}`}
            >
              <i className="hud-flow-dot" data-accent={city.accent} />
              <span className="hud-flow-name">{city.name}</span>
              {/* Contagem de arquivos: um número que existe de verdade, no lugar de uma
                  taxa que ninguém mediu. A barra abaixo continua carregando a atividade. */}
              <span className="hud-flow-rate">{city.fileCount.toLocaleString('pt-BR')}</span>
              {/* Barra de fundo proporcional ao pico: a comparação entre projetos tem que ser
                  lida sem passar pelos números. */}
              <i
                className="hud-flow-bar"
                data-accent={city.accent}
                style={{ width: `${(city.dataRate / peak) * 100}%` }}
              />
            </button>
          </li>
        ))}
      </ul>
      {hidden > 0 && <p className="hud-flow-more">+{hidden} projetos mais parados</p>}
    </section>
  );
}

/**
 * A legenda não é ajuda opcional: sem ela, altura e cor viram enfeite. É o contrato de leitura
 * do mundo (Lei X) impresso na tela.
 *
 * Desde a extensão da Lei X ela precisa ensinar DOIS canais, e o mais fácil de confundir é
 * justamente esse — por que uma cidade violeta pode estar acesa em cyan. Por isso os dois
 * blocos vêm rotulados pela pergunta que cada um responde, e não pelo nome técnico do canal.
 *
 * O bloco de classe também faz as vezes de CENSO: cada linha traz quantas cidades caíram ali.
 * Duas funções na mesma tinta — é a legenda e é a resposta de "de que esse disco é feito".
 */
export function LegendPanel({ cities }: { cities: City[] }) {
  const censo = new Map<Classe, number>();
  for (const c of cities) censo.set(c.classe, (censo.get(c.classe) ?? 0) + 1);
  const presentes = ORDEM_CLASSES.filter((c) => censo.has(c));

  return (
    <section className="hud-card hud-legend">
      <h3 className="hud-card-title">LEGENDA</h3>

      {/* Um só container rolável para os dois blocos: com uma lista rolando por bloco, cada um
          reivindicava o próprio piso de altura e a coluna estourava de novo. */}
      <div className="hud-legend-corpo">
      {presentes.length > 0 && (
        <>
          <h4 className="hud-legend-sub">COR DA BASE — O QUE É</h4>
          <ul>
            {presentes.map((c) => (
              <li key={c} data-classe={c} title={CLASSE_EXPLICACAO[c]}>
                <i className="hud-legend-swatch hud-swatch-classe" />
                {CLASSE_ROTULO[c].toUpperCase()}
                <span className="hud-legend-count">{censo.get(c)}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h4 className="hud-legend-sub">LUZ — COMO ESTÁ</h4>
      <ul>
        <li>
          <i className="hud-legend-swatch hud-swatch-city" />
          ATIVO / SAUDÁVEL
        </li>
        <li>
          <i className="hud-legend-swatch hud-swatch-andamento" />
          EM ANDAMENTO
        </li>
        <li>
          <i className="hud-legend-swatch hud-swatch-active" />
          CONEXÃO ATIVA
        </li>
        <li>
          <i className="hud-legend-swatch hud-swatch-idle" />
          CONEXÃO INATIVA
        </li>
        <li>
          <i className="hud-legend-swatch hud-swatch-territory" />
          FRONTEIRA (VOLUME)
        </li>
      </ul>
      </div>

      <p className="hud-legend-nota">Altura = tamanho · brilho da base = importância</p>
    </section>
  );
}
