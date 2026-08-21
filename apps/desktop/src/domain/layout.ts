import type { City, CityLink } from './city';
import { hashSeed, seededRandom } from './random';

// Posições das cidades deixam de ser escritas à mão. Dado real não vem com coordenada: o
// indexador entrega projetos, e alguém precisa decidir onde cada um fica no mundo.
//
// Requisito duro: o layout tem que ser ESTÁVEL. Se indexar duas vezes muda o lugar das
// cidades, a memória espacial do usuário — o único motivo de existir uma cidade em vez de uma
// lista — vira ruído. Por isso nada aqui usa Math.random nem depende da ordem de leitura do
// disco: a ordenação é canônica (peso, depois path) antes de qualquer coisa.

/** Folga mínima entre as bordas de duas plataformas. Menos que isso e as rotas não cabem. */
const GUTTER = 11;

/**
 * Célula de espiral quadrada: 0 no centro, depois anéis em volta.
 *
 * Espiral e não linha/grade porque a espiral mantém o conjunto compacto e centrado seja qual
 * for a contagem. Uma grade N×M obriga a escolher N antes de saber quantos projetos existem, e
 * troca de proporção toda vez que a contagem cruza um múltiplo — as cidades saltariam de lugar.
 */
export function spiralCell(index: number): [number, number] {
  if (index === 0) return [0, 0];

  // Anel em que o índice cai: o anel r termina no índice (2r+1)^2 - 1.
  const ring = Math.ceil((Math.sqrt(index + 1) - 1) / 2);
  const ringStart = (2 * ring - 1) ** 2;
  const sideLength = 2 * ring;
  const offset = index - ringStart;
  const side = Math.floor(offset / sideLength);
  const step = offset % sideLength;

  switch (side) {
    case 0:
      return [ring, -ring + step + 1];
    case 1:
      return [ring - step - 1, ring];
    case 2:
      return [-ring, ring - step - 1];
    default:
      return [-ring + step + 1, -ring];
  }
}

/** Plataformas são quadradas, então separação é Chebyshev e não euclidiana: duas cidades só
 *  colidem quando se sobrepõem nos DOIS eixos. */
function collides(
  x: number,
  z: number,
  radius: number,
  placed: Array<{ x: number; z: number; radius: number }>,
): boolean {
  for (const other of placed) {
    const needed = radius + other.radius + GUTTER;
    if (Math.abs(x - other.x) < needed && Math.abs(z - other.z) < needed) return true;
  }
  return false;
}

/** Tentativas por cidade antes de alargar a área de busca. Baixo demais espalha o mundo à toa;
 *  alto demais custa tempo em disco com dezenas de cidades. */
const DART_ATTEMPTS = 48;

/**
 * Espalha as cidades organicamente pelo mundo e devolve uma nova lista com `position`.
 *
 * ANTES era uma espiral quadrada: compacta e previsível, mas com cara de planilha — as cidades
 * ficavam alinhadas em linhas e colunas perfeitas, o que denuncia que a posição é índice de
 * array e não lugar. Trocado por semeadura por dardos (dart throwing, primo do Poisson disk):
 * cada cidade sorteia posições dentro de um disco até achar uma que não colida com as já postas.
 *
 * O que NÃO mudou: continua determinístico (semente derivada do id, que vem do caminho no
 * disco) e continua sem sobreposição. A ordenação canônica antes do sorteio garante que a
 * cidade maior seja posta primeiro, perto do centro — projeto grande ancora a região, e as
 * pequenas se acomodam em volta, que é como cidade de verdade cresce.
 */
export function layoutCities(cities: City[]): City[] {
  if (cities.length === 0) return [];
  if (cities.length === 1) return [{ ...cities[0], position: [0, 0] }];

  /**
   * IMPORTÂNCIA primeiro, tamanho depois.
   *
   * Antes só o tamanho contava, e num disco real isso entregava o centro do mundo para
   * `C:/Windows/WinSxS` — a maior pasta da máquina e a que menos interessa a alguém. A cidade
   * do seu trabalho ia parar num canto porque tem menos arquivos que o cache do Windows.
   * Nível na frente conserta a pergunta que o mapa responde: não "o que é maior", mas "o que
   * importa" — e o tamanho continua desempatando dentro de cada nível.
   */
  const ordered = [...cities].sort((a, b) => {
    const peso = b.nivel - a.nivel;
    if (peso !== 0) return peso;
    const weight = b.nodes.length - a.nodes.length;
    return weight !== 0 ? weight : a.sourcePath.localeCompare(b.sourcePath);
  });

  // Área necessária = soma das plataformas com folga, convertida em raio de disco. O fator
  // afrouxa o disco: apertado demais, quase todo dardo colide e a busca degenera em anéis
  // concêntricos — exatamente a aparência de grade que estamos fugindo.
  const areaNeeded = ordered.reduce(
    (sum, city) => sum + (city.radius * 2 + GUTTER) ** 2,
    0,
  );
  const baseRadius = Math.sqrt(areaNeeded / Math.PI) * 1.45;

  // Uma semente só para o conjunto: assim a disposição inteira é reprodutível, e não apenas
  // cada cidade isoladamente.
  const random = seededRandom(hashSeed(ordered.map((c) => c.id).join('|')));

  const placed: Array<{ x: number; z: number; radius: number }> = [];
  const positions = new Map<string, [number, number]>();

  ordered.forEach((city, index) => {
    // A primeira (a maior) ancora o centro. Sorteá-la deslocaria o mundo inteiro sem ganho.
    if (index === 0) {
      placed.push({ x: 0, z: 0, radius: city.radius });
      positions.set(city.id, [0, 0]);
      return;
    }

    /**
     * O nível encolhe o disco de sorteio: o que importa cai perto do miolo, o descartável é
     * empurrado para a borda.
     *
     * É viés, não regra rígida — o laço de fora alarga o disco quando não há vaga, então uma
     * cidade de trabalho nunca fica sem lugar por causa disto. E o mundo continua orgânico:
     * não são anéis por classe, são densidades diferentes no mesmo disco.
     */
    const proximidade = 0.45 + (1 - city.nivel / 5) * 0.55;
    let radius = baseRadius * proximidade;
    let x = 0;
    let z = 0;
    let found = false;

    // Alarga o disco quando os dardos não acham vaga. Sem este laço externo, um conjunto denso
    // travaria sem posição válida — e o fallback seria empilhar cidades no mesmo ponto.
    for (let round = 0; round < 40 && !found; round += 1) {
      for (let attempt = 0; attempt < DART_ATTEMPTS; attempt += 1) {
        // sqrt na distância: sem ele o sorteio concentra tudo no miolo do disco, porque área
        // cresce com o quadrado do raio.
        const angle = random() * Math.PI * 2;
        const distance = Math.sqrt(random()) * radius;
        x = Math.cos(angle) * distance;
        z = Math.sin(angle) * distance;

        if (!collides(x, z, city.radius, placed)) {
          found = true;
          break;
        }
      }
      radius *= 1.18;
    }

    placed.push({ x, z, radius: city.radius });
    positions.set(city.id, [x, z]);
  });

  // Devolve na ordem original: quem chamou pode depender dela para outras coisas.
  return cities.map((city) => ({ ...city, position: positions.get(city.id) ?? [0, 0] }));
}

/**
 * Deriva as conexões a partir das dependências declaradas de cada projeto.
 *
 * Pares são normalizados (menor id primeiro) e deduplicados: A→B e B→A são a mesma rua no
 * mundo, e desenhar as duas empilharia dois trilhos no mesmo lugar, dobrando o brilho e
 * fazendo uma dependência mútua parecer mais intensa que as outras.
 */
export function deriveLinks(
  cities: City[],
  dependencies: Array<{ from: string; to: string; active?: boolean }>,
): CityLink[] {
  const known = new Set(cities.map((c) => c.id));
  const seen = new Set<string>();
  const links: CityLink[] = [];

  for (const dep of dependencies) {
    if (dep.from === dep.to) continue;
    if (!known.has(dep.from) || !known.has(dep.to)) continue;

    const [a, b] = dep.from < dep.to ? [dep.from, dep.to] : [dep.to, dep.from];
    const key = `${a}::${b}`;
    if (seen.has(key)) continue;
    seen.add(key);

    links.push({
      id: key,
      // Preserva o sentido declarado: a seta do fluxo importa mesmo que o trilho seja o mesmo.
      from: dep.from,
      to: dep.to,
      kind: 'dependency',
      state: dep.active ? 'ACTIVE' : 'IDLE',
      transfer: dep.active ? 0.42 : 0,
    });
  }

  return links;
}

/** Máximo de vizinhos ligados ao mesmo eixo. Acima disso a região vira um leque ilegível de
 *  raios saindo de um ponto só. */
const MAX_VIZINHOS_POR_GRUPO = 10;

/**
 * ESTRADAS DE VIZINHANÇA — as ruas que ligam cidades da mesma região.
 *
 * Num disco real quase nenhum projeto declara dependência de outro, então o mapa nascia sem
 * uma única estrada: dezenas de cidades soltas, sem malha, sem noção de bairro. Mas existe uma
 * relação verdadeira e gratuita na árvore de diretórios — **projetos que moram na mesma pasta-mãe
 * são vizinhos**. Não é invenção: é um fato do disco, do mesmo tipo que a hierarquia (`15`).
 *
 * Topologia em ESTRELA, não em malha completa. Vinte irmãos ligados todos-com-todos são 190
 * arestas e o mapa principal vira a teia que a Lei XXIV proíbe. Em estrela são 19, e a leitura
 * é a de estrada local convergindo para uma via principal — que é o que a região de fato é.
 * O eixo é a maior cidade do grupo: projeto grande ancora o bairro.
 */
export function deriveNeighborhoods(cities: City[]): CityLink[] {
  const porPasta = new Map<string, City[]>();

  for (const city of cities) {
    const corte = city.sourcePath.lastIndexOf('/');
    // Caminho sem barra acontece no modo "escolher pasta": ali todo projeto é filho direto da
    // pasta escolhida, então todos são irmãos de uma raiz implícita. Descartá-los (como a
    // primeira versão fazia) deixava esse modo inteiro sem uma única estrada.
    const pai = corte > 0 ? city.sourcePath.slice(0, corte) : '<raiz>';
    const grupo = porPasta.get(pai);
    if (grupo) grupo.push(city);
    else porPasta.set(pai, [city]);
  }

  const links: CityLink[] = [];

  // Ordem canônica das pastas: sem ela, a ordem de leitura do disco decidiria quais grupos
  // entram no teto — e o mapa mudaria de forma entre indexações (Lei VIII).
  for (const pasta of [...porPasta.keys()].sort()) {
    const grupo = porPasta.get(pasta) ?? [];
    if (grupo.length < 2) continue;

    const ordenado = [...grupo].sort((a, b) => {
      const peso = b.nodes.length - a.nodes.length;
      return peso !== 0 ? peso : a.sourcePath.localeCompare(b.sourcePath);
    });

    const eixo = ordenado[0];
    for (const vizinho of ordenado.slice(1, MAX_VIZINHOS_POR_GRUPO + 1)) {
      links.push({
        id: `viz::${eixo.id}::${vizinho.id}`,
        from: eixo.id,
        to: vizinho.id,
        kind: 'neighbor',
        // Vizinhança não tem fluxo: é topologia, não tráfego. Marcar como ativa faria o painel
        // de conexões afirmar transferência que não existe.
        state: 'IDLE',
        transfer: 0,
      });
    }
  }

  return links;
}

/**
 * LAYOUT DE TERRITÓRIOS (países = volumes).
 *
 * Duas espirais aninhadas: cidades em espiral dentro do seu volume, volumes em espiral no
 * mundo. Aninhar em vez de espalhar tudo numa espiral só é o que faz o volume ser LEGÍVEL como
 * região — cidades do mesmo disco ficam vizinhas, e a fronteira desenhada em volta delimita
 * algo contíguo em vez de um punhado de plataformas espalhadas.
 *
 * Volumes são poucos e discretos (C:, D:, um pendrive), o que é exatamente o que um nível de
 * topo precisa: se houvesse centenas, a fronteira não significaria nada.
 */

/** Folga entre a última cidade de um volume e a fronteira desenhada. */
const BORDER_PAD = 9;
/** Vazio entre dois volumes. Generoso de propósito: é o que faz "outro disco" ler como outro
 *  lugar, e não como mais um bairro. */
const TERRITORY_GAP = 34;

export interface TerritoryBounds {
  id: string;
  center: [number, number];
  /** meia-largura e meia-profundidade da fronteira, no plano XZ */
  half: [number, number];
}

export function layoutTerritories(
  cities: City[],
): { cities: City[]; bounds: TerritoryBounds[] } {
  const groups = new Map<string, City[]>();
  for (const city of cities) {
    const key = city.territoryId ?? '';
    const group = groups.get(key);
    if (group) group.push(city);
    else groups.set(key, [city]);
  }

  // Sem território declarado (mundo de exemplo): comportamento antigo, uma espiral só.
  if (groups.size === 1 && groups.has('')) {
    return { cities: layoutCities(cities), bounds: [] };
  }

  const ids = [...groups.keys()].sort();
  const placedCities: City[] = [];
  const drafts: Array<{ id: string; local: City[]; half: [number, number] }> = [];

  for (const id of ids) {
    const local = layoutCities(groups.get(id) ?? []);
    let maxX = 0;
    let maxZ = 0;
    for (const city of local) {
      maxX = Math.max(maxX, Math.abs(city.position[0]) + city.radius);
      maxZ = Math.max(maxZ, Math.abs(city.position[1]) + city.radius);
    }
    drafts.push({ id, local, half: [maxX + BORDER_PAD, maxZ + BORDER_PAD] });
  }

  // Passo do mundo pelo MAIOR território, pelo mesmo motivo que o passo das cidades usa o
  // maior raio: passo variável desalinha as fronteiras e o mapa perde a leitura de atlas.
  const step =
    Math.max(...drafts.map((d) => Math.max(d.half[0], d.half[1]))) * 2 + TERRITORY_GAP;

  const bounds: TerritoryBounds[] = [];
  drafts.forEach((draft, i) => {
    const [cx, cz] = spiralCell(i);
    const center: [number, number] = [cx * step, cz * step];
    bounds.push({ id: draft.id, center, half: draft.half });
    for (const city of draft.local) {
      placedCities.push({
        ...city,
        position: [city.position[0] + center[0], city.position[1] + center[1]],
      });
    }
  });

  return { cities: placedCities, bounds };
}
