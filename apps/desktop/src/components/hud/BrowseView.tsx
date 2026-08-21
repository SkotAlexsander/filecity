import { useMemo, useState } from 'react';
import type { City, CityLink, CityNode } from '../../domain/city';
import { useSelection } from '../../state/selection';
import type { ViewId } from './Sidebar';

interface Props {
  view: ViewId;
  cities: City[];
  links: CityLink[];
  onClose: () => void;
}

/** Teto de linhas renderizadas. Um disco indexado tem dezenas de milhares de arquivos, e
 *  montar tudo em DOM trava a janela — a busca é que encontra, não a rolagem infinita. */
const MAX_LINHAS = 300;

interface Linha {
  key: string;
  label: string;
  detail: string;
  cityId: string;
  nodeId?: string;
}

/**
 * As telas da barra lateral que antes eram botões desabilitados.
 *
 * Todas compartilham a mesma estrutura — lista filtrável cujo item leva a câmera até o alvo —
 * porque é isso que elas são: recortes diferentes do MESMO mundo já indexado. Nenhuma consulta
 * o disco de novo; navegar por lista e navegar pela cidade são duas leituras do mesmo dado
 * (Lei XXVIII: nenhum modo é "menor", só outra leitura).
 */
export function BrowseView({ view, cities, links, onClose }: Props) {
  const [busca, setBusca] = useState('');
  const { selectCity, selectNode } = useSelection();

  const { titulo, linhas, resumo } = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const casa = (texto: string) => !termo || texto.toLowerCase().includes(termo);

    if (view === 'projetos') {
      const ordenadas = [...cities].sort((a, b) => b.fileCount - a.fileCount);
      const itens: Linha[] = ordenadas
        .filter((c) => casa(c.name) || casa(c.sourcePath))
        .map((c) => ({
          key: c.id,
          label: c.name,
          detail: `${c.fileCount.toLocaleString('pt-BR')} arquivos · ${c.status}`,
          cityId: c.id,
        }));
      return {
        titulo: 'PROJETOS',
        linhas: itens,
        resumo: `${cities.length} projetos indexados`,
      };
    }

    if (view === 'arquivos' || view === 'skills') {
      const querSkill = view === 'skills';
      const itens: Linha[] = [];
      for (const city of cities) {
        for (const node of city.nodes) {
          const ehSkill = node.kind === 'skill';
          if (querSkill !== ehSkill) continue;
          if (!casa(node.name) && !casa(city.name)) continue;
          itens.push({
            key: node.id,
            label: node.name,
            detail: `${city.name}${node.containedFiles ? ` · ${node.containedFiles} arq` : ''}`,
            cityId: city.id,
            nodeId: node.id,
          });
        }
      }
      return {
        titulo: querSkill ? 'SKILLS' : 'ARQUIVOS',
        linhas: itens,
        resumo: `${itens.length.toLocaleString('pt-BR')} itens`,
      };
    }

    if (view === 'conexoes') {
      const nome = (id: string) => cities.find((c) => c.id === id)?.name ?? id;
      const itens: Linha[] = links
        .filter((l) => casa(nome(l.from)) || casa(nome(l.to)))
        .map((l) => ({
          key: l.id,
          label: `${nome(l.from)} → ${nome(l.to)}`,
          detail: l.state === 'ACTIVE' ? 'ativa' : 'ociosa',
          cityId: l.from,
        }));
      return {
        titulo: 'CONEXÕES',
        linhas: itens,
        // Diz o que é vazio e por quê. "0 conexões" sozinho parece defeito.
        resumo: links.length
          ? `${links.length} conexões entre projetos`
          : 'nenhuma dependência detectada entre os projetos indexados',
      };
    }

    // ANÁLISES: distribuição por extensão, os maiores e os mais recentes.
    const porExtensao = new Map<string, { n: number; bytes: number }>();
    let totalNodes = 0;
    const maiores: Array<{ node: CityNode; city: City }> = [];

    for (const city of cities) {
      for (const node of city.nodes) {
        totalNodes += 1;
        const ponto = node.name.lastIndexOf('.');
        const ext = ponto > 0 ? node.name.slice(ponto).toLowerCase() : '(sem extensão)';
        const atual = porExtensao.get(ext) ?? { n: 0, bytes: 0 };
        atual.n += 1;
        porExtensao.set(ext, atual);
        maiores.push({ node, city });
      }
    }

    // Altura é derivada do tamanho (indexing.ts::heightFromSize), então ordenar por altura
    // ordena por tamanho sem precisar guardar os bytes de novo em cada prédio.
    maiores.sort((a, b) => b.node.height - a.node.height);

    const ranking = [...porExtensao.entries()]
      .sort((a, b) => b[1].n - a[1].n)
      .filter(([ext]) => casa(ext))
      .slice(0, 40);

    const itens: Linha[] = ranking.map(([ext, dados]) => ({
      key: `ext:${ext}`,
      label: ext,
      detail: `${dados.n.toLocaleString('pt-BR')} arquivos · ${((dados.n / Math.max(totalNodes, 1)) * 100).toFixed(1)}%`,
      cityId: '',
    }));

    return {
      titulo: 'ANÁLISES',
      linhas: itens,
      resumo: `${totalNodes.toLocaleString('pt-BR')} prédios · ${porExtensao.size} extensões distintas`,
    };
  }, [view, cities, links, busca]);

  const visiveis = linhas.slice(0, MAX_LINHAS);
  const ocultas = linhas.length - visiveis.length;

  return (
    <section className="hud-card hud-browse">
      <header className="hud-browse-head">
        <h3 className="hud-card-title">{titulo}</h3>
        <button type="button" className="hud-browse-close" onClick={onClose} title="Fechar">
          ✕
        </button>
      </header>

      <p className="hud-browse-summary">{resumo}</p>

      <input
        className="hud-browse-search"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        placeholder="filtrar…"
        aria-label={`Filtrar ${titulo}`}
      />

      <ul className="hud-browse-list">
        {visiveis.length === 0 && <li className="hud-browse-empty">nada encontrado</li>}
        {visiveis.map((linha) => (
          <li key={linha.key}>
            <button
              type="button"
              // Análises listam extensões, que não são lugar no mundo — sem alvo, o item
              // informa em vez de navegar. Botão que parece clicável e não faz nada é pior
              // que texto.
              disabled={!linha.cityId}
              onClick={() => {
                if (!linha.cityId) return;
                if (linha.nodeId) selectNode(linha.cityId, linha.nodeId);
                else selectCity(linha.cityId);
              }}
            >
              <span className="hud-browse-label">{linha.label}</span>
              <span className="hud-browse-detail">{linha.detail}</span>
            </button>
          </li>
        ))}
        {ocultas > 0 && (
          <li className="hud-browse-empty">
            +{ocultas.toLocaleString('pt-BR')} não listados — refine o filtro
          </li>
        )}
      </ul>
    </section>
  );
}
