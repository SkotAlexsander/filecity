import { Fragment, useCallback, useMemo, useState } from 'react';
import type { City } from '../../domain/city';
import { type Classe, CLASSE_ROTULO, ORDEM_CLASSES } from '../../domain/classes';
import { IconFolder } from './icons';

interface Territorio {
  id: string;
  label: string;
  usage: number;
}

interface Props {
  cities: City[];
  territories: Territorio[];
  modo: 'projetos' | 'discos';
  /** há host para ler o disco */
  hospedado: boolean;
  /** os caminhos exibidos existem de verdade (só depois de indexar) */
  navegavel: boolean;
  onAbrir: (caminho: string, cityId?: string) => void;
}

type Agrupamento = 'classe' | 'volume' | 'nenhum';
type Ordem = 'relevancia' | 'nome' | 'tamanho' | 'data';

const CHAVE_FIXADOS = 'filecity:projetos:fixados';
const CHAVE_RECENTES = 'filecity:projetos:recentes';
const MAX_RECENTES = 8;

function lerLista(chave: string): string[] {
  try {
    const cru = localStorage.getItem(chave);
    const lista = cru ? JSON.parse(cru) : [];
    return Array.isArray(lista) ? lista.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function gravarLista(chave: string, lista: string[]) {
  try { localStorage.setItem(chave, JSON.stringify(lista)); } catch { /* cota cheia */ }
}

function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  if (bytes < 1024 ** 2) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function formatData(iso?: string): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const dias = Math.floor((Date.now() - t) / 86_400_000);
  if (dias <= 0) return 'hoje';
  if (dias === 1) return 'ontem';
  if (dias < 30) return `há ${dias} d`;
  return new Date(t).toLocaleDateString('pt-BR', { month: '2-digit', year: '2-digit' });
}

/**
 * Encurta o caminho pelo MEIO, preservando as pontas.
 *
 * O começo diz o volume e o fim diz a pasta; o miolo é o que menos identifica. Cortar só o
 * fim (o `text-overflow` do CSS) apaga justamente a parte que a pessoa reconhece.
 */
function caminhoCurto(caminho: string, limite = 44): string {
  if (caminho.length <= limite) return caminho;
  const partes = caminho.split('/');
  if (partes.length <= 3) return `…${caminho.slice(-(limite - 1))}`;
  return `${partes[0]}/…/${partes.slice(-2).join('/')}`;
}

/**
 * TELA DE PARTIDA — escolher por onde entrar no disco.
 *
 * Antes era uma grade única, ordenada por importância. Com quatro projetos de exemplo isso
 * funcionava; com os **oitenta** que um volume real produz, vira uma parede de fichas iguais
 * onde achar a sua é tarefa de leitura, não de reconhecimento.
 *
 * O que estrutura a parede, em ordem de força:
 *
 * 1. **Fixados** — a resposta para "eu volto sempre nos mesmos três". Fica no topo, separado,
 *    e sobrevive a fechar o app.
 * 2. **Recentes** — a segunda resposta mais frequente, e de graça: é só lembrar o que abriu.
 * 3. **Agrupamento** por classe (o quê) ou por volume (onde). Os dois são eixos legítimos e
 *    diferentes; qual serve depende da pergunta, então ambos existem e a escolha é do usuário.
 *
 * A ficha também passou a dizer **caminho, tamanho e data** — sem eles, dois projetos de nome
 * parecido em discos diferentes eram indistinguíveis.
 */
export function ProjectPicker({
  cities, territories, modo, hospedado, navegavel, onAbrir,
}: Props) {
  const [filtro, setFiltro] = useState('');
  const [destino, setDestino] = useState('');
  const [agrupamento, setAgrupamento] = useState<Agrupamento>('classe');
  const [ordem, setOrdem] = useState<Ordem>('relevancia');
  const [fixados, setFixados] = useState<string[]>(() => lerLista(CHAVE_FIXADOS));
  const [recentes] = useState<string[]>(() => lerLista(CHAVE_RECENTES));

  const discos = modo === 'discos';

  const alternarFixado = useCallback((caminho: string) => {
    setFixados((atuais) => {
      const proximo = atuais.includes(caminho)
        ? atuais.filter((c) => c !== caminho)
        : [...atuais, caminho];
      gravarLista(CHAVE_FIXADOS, proximo);
      return proximo;
    });
  }, []);

  const abrir = useCallback((city: City) => {
    const proximos = [city.sourcePath, ...recentes.filter((c) => c !== city.sourcePath)]
      .slice(0, MAX_RECENTES);
    gravarLista(CHAVE_RECENTES, proximos);
    onAbrir(city.sourcePath, city.id);
  }, [recentes, onAbrir]);

  const ordenar = useCallback((lista: City[]) => {
    return [...lista].sort((a, b) => {
      switch (ordem) {
        case 'nome': return a.name.localeCompare(b.name, 'pt-BR');
        case 'tamanho': return b.approxBytes - a.approxBytes;
        case 'data':
          return Date.parse(b.modifiedAt ?? '') - Date.parse(a.modifiedAt ?? '') || 0;
        default:
          return b.nivel - a.nivel || b.fileCount - a.fileCount;
      }
    });
  }, [ordem]);

  const encontrados = useMemo(() => {
    const termo = filtro.trim().toLowerCase();
    if (!termo) return cities;
    // Casa NOME e CAMINHO: procurar "10-projetos" é tão legítimo quanto procurar "filecity",
    // e antes só o nome contava.
    return cities.filter(
      (c) => c.name.toLowerCase().includes(termo) || c.sourcePath.toLowerCase().includes(termo),
    );
  }, [cities, filtro]);

  /** Fixados e recentes só aparecem sem filtro: com busca ativa, a lista é a resposta. */
  const mostrarAtalhos = !filtro.trim();
  const porCaminho = useMemo(
    () => new Map(cities.map((c) => [c.sourcePath, c])),
    [cities],
  );
  const cidadesFixadas = mostrarAtalhos
    ? fixados.map((c) => porCaminho.get(c)).filter((c): c is City => Boolean(c))
    : [];
  const cidadesRecentes = mostrarAtalhos
    ? recentes
        .filter((c) => !fixados.includes(c))
        .map((c) => porCaminho.get(c))
        .filter((c): c is City => Boolean(c))
    : [];

  /** Grupos na ordem certa: classes pela importância, volumes pela letra. */
  const grupos = useMemo(() => {
    const restantes = encontrados.filter(
      (c) => !mostrarAtalhos || (!fixados.includes(c.sourcePath) && !recentes.includes(c.sourcePath)),
    );

    interface Grupo { chave: string; titulo: string; classe?: Classe; cidades: City[] }

    if (agrupamento === 'nenhum') {
      const unico: Grupo[] = [
        { chave: 'todos', titulo: `${restantes.length} projetos`, cidades: ordenar(restantes) },
      ];
      return unico;
    }

    const mapa = new Map<string, City[]>();
    for (const c of restantes) {
      // Sem volume declarado (mundo de exemplo) o grupo precisa de nome próprio: um travessão
      // solto no cabeçalho não diz o que aquelas fichas têm em comum.
      const chave = agrupamento === 'classe' ? c.classe : (c.territoryId ?? 'sem volume');
      const atual = mapa.get(chave);
      if (atual) atual.push(c);
      else mapa.set(chave, [c]);
    }

    const chaves = agrupamento === 'classe'
      ? (ORDEM_CLASSES as string[]).filter((k) => mapa.has(k))
      : [...mapa.keys()].sort();

    const saida: Grupo[] = chaves.map((chave) => {
      const lista = mapa.get(chave) ?? [];
      const rotulo = agrupamento === 'classe'
        ? CLASSE_ROTULO[chave as Classe]
        : (territories.find((t) => t.id === chave)?.label || chave);
      return {
        chave,
        titulo: `${rotulo} · ${lista.length}`,
        classe: agrupamento === 'classe' ? (chave as Classe) : undefined,
        cidades: ordenar(lista),
      };
    });
    return saida;
  }, [encontrados, agrupamento, ordenar, territories, mostrarAtalhos, fixados, recentes]);

  function Ficha({ city, atalho }: { city: City; atalho?: boolean }) {
    const fixado = fixados.includes(city.sourcePath);
    return (
      <div className="explorer-projeto" data-classe={city.classe} data-atalho={atalho}>
        <button
          type="button"
          className="explorer-projeto-alvo"
          onClick={() => abrir(city)}
          title={`${city.sourcePath}\n${city.motivoClasse}`}
        >
          <span className="explorer-projeto-topo">
            <IconFolder />
            <span className="explorer-projeto-nome">{city.name}</span>
            <span className="explorer-classe-tag" data-classe={city.classe}>
              {CLASSE_ROTULO[city.classe]}
            </span>
          </span>
          <span className="explorer-projeto-caminho">{caminhoCurto(city.sourcePath)}</span>
          <span className="explorer-projeto-info">
            {city.fileCount.toLocaleString('pt-BR')} arq
            <i>·</i>{formatBytes(city.approxBytes)}
            <i>·</i>{formatData(city.modifiedAt)}
          </span>
        </button>
        {/* Fixar fica FORA do botão de abrir: aninhar botão em botão é HTML inválido e o
            clique interno vaza para o de fora, abrindo o projeto ao tentar favoritar. */}
        <button
          type="button"
          className="explorer-fixar"
          data-ativo={fixado}
          aria-label={fixado ? 'Desafixar' : 'Fixar no topo'}
          title={fixado ? 'Desafixar' : 'Fixar no topo'}
          onClick={() => alternarFixado(city.sourcePath)}
        >
          {fixado ? '★' : '☆'}
        </button>
      </div>
    );
  }

  return (
    <>
      {!hospedado && (
        <p className="explorer-nota">
          Navegar pastas exige o aplicativo — no navegador o caminho real não é acessível.
        </p>
      )}
      {hospedado && !navegavel && (
        <p className="explorer-nota">
          Estes são projetos do mundo de exemplo — os caminhos deles não existem em disco.
          Use INDEXAR DISCOS, no topo, ou digite um caminho abaixo.
        </p>
      )}

      <div className="explorer-partida">
        <input
          className="explorer-busca"
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          placeholder={discos ? 'filtrar volumes…' : 'filtrar por nome ou caminho…'}
          aria-label={discos ? 'Filtrar volumes' : 'Filtrar projetos'}
        />
        {hospedado && (
          <form
            className="explorer-ir"
            onSubmit={(e) => {
              e.preventDefault();
              const alvo = destino.trim().replace(/\\/g, '/');
              if (!alvo) return;
              setDestino('');
              onAbrir(/^[A-Za-z]:$/.test(alvo) ? `${alvo}/` : alvo);
            }}
          >
            <input
              value={destino}
              spellCheck={false}
              placeholder="ou vá direto a um caminho: C:/Users…"
              aria-label="Ir para o caminho"
              onChange={(e) => setDestino(e.target.value)}
            />
            <button type="submit">IR</button>
          </form>
        )}
      </div>

      {/* Aparece com dois projetos ou mais. O corte estava em seis, e escondia o controle
          justamente no mundo de exemplo — onde ninguém (nem a bancada) o exercitava. Uma
          linha de altura não é preço para pagar por perder descoberta e verificação. */}
      {!discos && cities.length > 1 && (
        <div className="explorer-organizar">
          <span>AGRUPAR</span>
          {(['classe', 'volume', 'nenhum'] as Agrupamento[]).map((a) => (
            <button
              key={a}
              type="button"
              data-ativo={agrupamento === a}
              onClick={() => setAgrupamento(a)}
            >
              {a === 'nenhum' ? 'nada' : a}
            </button>
          ))}
          <span className="explorer-organizar-sep">ORDENAR</span>
          <select value={ordem} onChange={(e) => setOrdem(e.target.value as Ordem)} aria-label="Ordenar">
            <option value="relevancia">relevância</option>
            <option value="nome">nome</option>
            <option value="tamanho">tamanho</option>
            <option value="data">modificado</option>
          </select>
        </div>
      )}

      <div className="explorer-projetos">
        {discos &&
          territories
            .filter((t) => !filtro || t.id.toLowerCase().includes(filtro.toLowerCase()))
            .map((t) => (
              <button
                key={t.id}
                type="button"
                className="explorer-projeto explorer-volume"
                onClick={() => hospedado && onAbrir(`${t.id}/`)}
                title={t.id}
              >
                <IconFolder />
                <span className="explorer-projeto-nome">
                  {t.id} {t.label !== t.id && `— ${t.label}`}
                </span>
                <span className="explorer-uso">
                  <i style={{ width: `${Math.round(t.usage * 100)}%` }} />
                </span>
                <span className="explorer-projeto-info">{(t.usage * 100).toFixed(0)}% em uso</span>
              </button>
            ))}

        {discos && territories.length === 0 && (
          <p className="explorer-nota">Indexe os discos primeiro (botão INDEXAR DISCOS, no topo).</p>
        )}

        {!discos && (
          <>
            {cidadesFixadas.length > 0 && (
              <>
                <h4 className="explorer-grupo explorer-grupo-atalho">
                  ★ FIXADOS<span>{cidadesFixadas.length}</span>
                </h4>
                {cidadesFixadas.map((c) => <Ficha key={`f:${c.id}`} city={c} atalho />)}
              </>
            )}

            {cidadesRecentes.length > 0 && (
              <>
                <h4 className="explorer-grupo explorer-grupo-atalho">
                  RECENTES<span>{cidadesRecentes.length}</span>
                </h4>
                {cidadesRecentes.map((c) => <Ficha key={`r:${c.id}`} city={c} atalho />)}
              </>
            )}

            {grupos.map((g) => (
              <Fragment key={g.chave}>
                {agrupamento !== 'nenhum' && (
                  <h4 className="explorer-grupo" data-classe={g.classe}>
                    {g.titulo}
                  </h4>
                )}
                {g.cidades.map((c) => <Ficha key={c.id} city={c} />)}
              </Fragment>
            ))}

            {encontrados.length === 0 && (
              <p className="explorer-nota">nenhum projeto corresponde a “{filtro}”.</p>
            )}
          </>
        )}
      </div>
    </>
  );
}
