import { useEffect, useMemo, useRef, useState } from 'react';
import { deriveActivitySeries } from '../../domain/telemetry';
import { useSelection } from '../../state/selection';
import { useWorld } from '../../state/world';
import { IndexButton } from './IndexButton';
import { IconBrand, IconSearch } from './icons';

interface Hit {
  cityId: string;
  nodeId?: string;
  label: string;
  context: string;
  /** caminho real no disco — o que torna o resultado ABRÍVEL, não só localizável */
  path: string;
}

const MAX_HITS = 7;

/** Sparkline da atividade. SVG cru em vez de biblioteca de gráfico: são 16 pontos numa
 *  polilinha — qualquer lib aqui seria mais código de configuração do que de desenho. */
function Sparkline({ serie }: { serie: number[] }) {
  const path = useMemo(() => {
    const w = 62;
    const h = 18;
    if (serie.length < 2) return '';
    return serie
      .map((v, i) => {
        const x = (i / (serie.length - 1)) * w;
        const y = h - v * h;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  }, [serie]);

  return (
    <svg width={62} height={18} className="hud-spark" aria-hidden="true">
      <path d={path} fill="none" stroke="currentColor" strokeWidth={1.2} />
    </svg>
  );
}

interface Props {
  /** abre a sessão de arquivos já dentro da pasta indicada */
  onAbrirPasta: (caminho: string) => void;
}

export function TopBar({ onAbrirPasta }: Props) {
  const { cities, links, hostVivo, scan } = useWorld();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const { selectCity, selectNode } = useSelection();

  // Índice achatado de tudo que é buscável. Memoizado sobre `cities` porque remontá-lo a cada
  // tecla desperdiçaria trabalho proporcional ao tamanho do disco indexado.
  const index = useMemo<Hit[]>(() => {
    const hits: Hit[] = [];
    for (const city of cities) {
      hits.push({
        cityId: city.id, label: city.name, context: 'PROJETO', path: city.sourcePath,
      });
      for (const node of city.nodes) {
        hits.push({
          cityId: city.id,
          nodeId: node.id,
          label: node.name,
          context: `${node.kind === 'skill' ? 'SKILL' : 'ARQUIVO'} · ${city.name}`,
          path: node.sourcePath,
        });
      }
    }
    return hits;
  }, [cities]);

  /**
   * Casa NOME e CAMINHO.
   *
   * Só o nome era metade da busca: procurar `10-projetos` ou `AppData` é tão legítimo
   * quanto procurar `main.tsx`, e antes não devolvia nada. O caminho no índice também é o
   * que permite ABRIR a pasta do resultado, em vez de só voar a câmera até o prédio.
   */
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return index
      .filter((h) => h.label.toLowerCase().includes(q) || h.path.toLowerCase().includes(q))
      .slice(0, MAX_HITS);
  }, [index, query]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }
      // ESC dentro da busca fecha a busca antes de mexer na câmera — senão o usuário perde a
      // seleção só por querer sair do campo de texto.
      if (e.key === 'Escape' && document.activeElement === inputRef.current) {
        e.stopPropagation();
        setQuery('');
        setOpen(false);
        inputRef.current?.blur();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  function commit(hit: Hit) {
    if (hit.nodeId) selectNode(hit.cityId, hit.nodeId);
    else selectCity(hit.cityId);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  }

  const activeLinks = links.filter((l) => l.state === 'ACTIVE').length;

  /**
   * Atividade REAL, derivada do índice. Antes era uma constante, e a tela dizia 81% em
   * qualquer máquina, para sempre. `Date.now()` entra quando as cidades mudam e não a cada
   * render: a série é por DIA, então recalcular por quadro não mudaria um pixel e custaria
   * uma varredura de todos os nós.
   */
  const atividade = useMemo(() => deriveActivitySeries(cities, Date.now()), [cities]);

  const estado = scan.phase === 'scanning'
    ? { texto: 'LENDO', classe: 'hud-lendo' }
    : hostVivo === null
      ? { texto: 'NAVEGADOR', classe: 'hud-sem-host' }
      : hostVivo
        ? { texto: 'ONLINE', classe: 'hud-online' }
        : { texto: 'SEM HOST', classe: 'hud-caiu' };

  return (
    <header className="hud-top">
      <div className="hud-brand">
        <IconBrand className="hud-brand-mark" />
        <div className="hud-brand-text">
          <span className="hud-brand-name">CIDADE</span>
          <span className="hud-brand-sub">WORK VISUALIZER</span>
        </div>
        <IndexButton />
      </div>

      <div className="hud-search-wrap">
        <div className="hud-search">
          <IconSearch className="hud-search-icon" />
          <input
            ref={inputRef}
            className="hud-search-input"
            value={query}
            placeholder="Buscar projetos, arquivos ou skills..."
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            // Blur adiado: sem isso o clique no resultado desmonta a lista antes do clique
            // chegar nela, e a busca fica impossível de usar com o mouse.
            onBlur={() => window.setTimeout(() => setOpen(false), 120)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results.length > 0) commit(results[0]);
            }}
          />
          <kbd className="hud-kbd">CTRL + K</kbd>
        </div>

        {open && results.length > 0 && (
          <ul className="hud-results">
            {results.map((hit) => (
              <li key={`${hit.cityId}:${hit.nodeId ?? 'city'}`}>
                <button type="button" onMouseDown={() => commit(hit)}>
                  <span className="hud-result-label">{hit.label}</span>
                  <span className="hud-result-path">{hit.path}</span>
                  <span className="hud-result-context">{hit.context}</span>
                </button>
                {/* Achar o arquivo e ganhar um prédio 3D era meio caminho. Este botão
                    fecha o ciclo: leva à PASTA, onde dá para mexer nele. */}
                <button
                  type="button"
                  className="hud-result-abrir"
                  title="Abrir a pasta"
                  onMouseDown={() => {
                    const corte = hit.path.lastIndexOf('/');
                    const pasta = hit.nodeId && corte > 2 ? hit.path.slice(0, corte) : hit.path;
                    onAbrirPasta(pasta);
                    setQuery('');
                    setOpen(false);
                    inputRef.current?.blur();
                  }}
                >
                  PASTA
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="hud-stats">
        <div className="hud-stat">
          <span className="hud-stat-label">SISTEMA</span>
          {/* Estado MEDIDO: o host é consultado a cada 4 s. Antes era a palavra ONLINE
              cravada, que continuava garantindo que estava tudo bem com o host morto e o
              resto da tela congelada. */}
          <span
            className={`hud-stat-value ${estado.classe}`}
            title={hostVivo === false ? 'o host parou de responder' : undefined}
          >
            <i className="hud-dot" />
            {estado.texto}
          </span>
        </div>
        <div className="hud-stat">
          <span className="hud-stat-label">NÓS ATIVOS</span>
          <span className="hud-stat-value">{String(cities.length).padStart(2, '0')}</span>
        </div>
        <div className="hud-stat">
          <span className="hud-stat-label">CONEXÕES</span>
          <span className="hud-stat-value">
            {links.length}
            <em className="hud-stat-sub">/{activeLinks} ativas</em>
          </span>
        </div>
        <div
          className="hud-stat hud-stat-wide"
          title={
            atividade.medido
              ? `${atividade.percentual}% dos projetos mexidos nos últimos 7 dias · pico de ${atividade.pico.toLocaleString('pt-BR')} arquivos num dia`
              : 'sem datas legíveis no índice'
          }
        >
          <span className="hud-stat-label">ATIVIDADE</span>
          <span className="hud-stat-value hud-stat-inline">
            {/* Sem dado, um traço. Um "0%" AFIRMARIA que nada foi mexido, que é diferente
                de não saber — e é exatamente a mentira que este medidor contava antes. */}
            {atividade.medido ? `${atividade.percentual}%` : '—'}
            <Sparkline serie={atividade.serie} />
          </span>
        </div>
      </div>
    </header>
  );
}
