import { BoxGeometry, BufferGeometry, BufferAttribute, Color, EdgesGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityNode } from '../../domain/city';
import { classColor } from '../../domain/cityColors';

/**
 * Funde todos os prédios de uma cidade numa única geometria.
 *
 * Motivo: um mesh por arquivo custa um draw call por arquivo, e mais um por causa das arestas.
 * Um projeto de 800 arquivos vira 1600 draw calls — a GPU passa mais tempo recebendo ordens do
 * que desenhando, e a taxa de quadros despenca antes mesmo de o disco real entrar em cena.
 * Fundido, uma cidade inteira custa 2 draw calls, independente do tamanho do projeto.
 *
 * O preço: perde-se o mesh individual, então hover/seleção não podem mais trocar o material de
 * um prédio. Resolvido por fora, com um único mesh de destaque que se move para o prédio ativo
 * (ver `Highlight` em CityMesh) — barato, porque só existe um por vez.
 */

/** Triângulos por caixa. Fixo (BoxGeometry sempre indexa 12), e é o que permite mapear o
 *  `faceIndex` devolvido pelo raycaster de volta para o índice do prédio. */
export const FACES_PER_BOX = 12;

/** Coordenada de um texel garantidamente preto na textura de janelas. Faces de topo e base são
 *  colapsadas nele: sem isso o telhado ganharia janelas e o prédio pareceria tombado. */
const DARK_UV: [number, number] = [0.03, 0.98];

/** Índices dos vértices das faces +Y e -Y numa BoxGeometry (ordem: +x, -x, +y, -y, +z, -z,
 *  4 vértices cada). */
const TOP_BOTTOM_START = 8;
const TOP_BOTTOM_END = 16;

function hash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

function boxFor(node: CityNode): BoxGeometry {
  const geometry = new BoxGeometry(node.footprint, node.height, node.footprint);

  // Escala e deslocamento de UV assados por prédio. É assim que se mantém variedade de janelas
  // com uma textura só: `repeat` e `offset` moram na textura (global), mas em UV são por
  // vértice — e portanto sobrevivem à fusão.
  const uv = geometry.attributes.uv;
  const repeatX = Math.max(1, Math.round(node.footprint * 2));
  const repeatY = Math.max(1, Math.round(node.height * 1.6));
  const offsetX = hash(node.id);
  const offsetY = hash(`${node.id}#v`);

  for (let i = 0; i < uv.count; i += 1) {
    if (i >= TOP_BOTTOM_START && i < TOP_BOTTOM_END) {
      uv.setXY(i, DARK_UV[0], DARK_UV[1]);
      continue;
    }
    uv.setXY(i, uv.getX(i) * repeatX + offsetX, uv.getY(i) * repeatY + offsetY);
  }

  geometry.translate(node.offset[0], node.height / 2, node.offset[1]);
  return geometry;
}

export function buildCityGeometry(nodes: CityNode[]): {
  solid: BufferGeometry;
  edges: BufferGeometry;
} {
  if (nodes.length === 0) {
    return { solid: new BufferGeometry(), edges: new BufferGeometry() };
  }

  const boxes = nodes.map(boxFor);

  // As arestas saem das MESMAS caixas já posicionadas, antes do descarte — recalcular a partir
  // da geometria fundida devolveria também as linhas onde dois prédios se tocam.
  //
  // Cada aresta leva a COR DA CLASSE do seu prédio, como atributo de vértice. É o único jeito
  // de ter cor por prédio depois da fusão: material é um só, então a variação tem que morar na
  // geometria. Dentro de uma cidade isso separa, sem ler um nome, o código do `node_modules`
  // que mora ao lado dele (Lei X, canal matéria — a janela acesa continua sendo o estado).
  const cor = new Color();
  const edgeParts = boxes.map((box, i) => {
    const parte = new EdgesGeometry(box, 15);
    cor.set(classColor(nodes[i].classe));
    const n = parte.attributes.position.count;
    const cores = new Float32Array(n * 3);
    for (let v = 0; v < n; v += 1) {
      cores[v * 3] = cor.r;
      cores[v * 3 + 1] = cor.g;
      cores[v * 3 + 2] = cor.b;
    }
    parte.setAttribute('color', new BufferAttribute(cores, 3));
    return parte;
  });

  const solid = mergeGeometries(boxes, false) ?? new BufferGeometry();
  const edges = mergeGeometries(edgeParts, false) ?? new BufferGeometry();

  // As peças intermediárias não são mais referenciadas por ninguém; sem dispose explícito os
  // buffers ficariam na GPU até o GC do three, que nunca roda sozinho.
  boxes.forEach((box) => box.dispose());
  edgeParts.forEach((part) => part.dispose());

  return { solid, edges };
}

/** Converte o `faceIndex` de uma interseção no índice do prédio dentro da cidade. */
export function nodeIndexFromFace(faceIndex: number): number {
  return Math.floor(faceIndex / FACES_PER_BOX);
}
