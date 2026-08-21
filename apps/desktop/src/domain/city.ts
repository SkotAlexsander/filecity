// Tipos de domínio — REFORMULAÇÃO (Lei V revisada).
//
// Hierarquia anterior:  Distrito > Prédio(=projeto) > Arquivo
// Hierarquia nova:      Cidade(=projeto) > Prédio(=arquivo ou skill), + Conexões entre cidades
//
// Modelo híbrido: `sourcePath` amarra cada entidade ao filesystem real (Lei I: o disco é a
// fonte de verdade), mas a topologia exibida é de TRABALHO — o que está ativo, o que está
// fluindo, o que depende do quê. Um projeto sem atividade é uma cidade apagada, não some.

import type { Classe } from './classes';

export type EntityState =
  | 'CALM'
  | 'ACTIVE'
  | 'BUSY'
  | 'WARNING'
  | 'ARCHIVED'
  | 'SYNCED'
  | 'CHANGED'
  | 'CONFLICT';

/** Status do projeto exibido no card da cidade (HUD). Deriva de EntityState agregado. */
export type ProjectStatus = 'ATIVO' | 'EM ANDAMENTO' | 'OCIOSO' | 'ARQUIVADO';

/** Um prédio = um arquivo ou uma skill (Lei V revisada). Nunca uma pasta: pasta vira quadra. */
// 'folder' existe só no modo disco inteiro: um prédio que resume uma subpasta quando a
// cidade tem arquivos demais para um prédio cada (ver platform/classify.ts).
export type NodeKind = 'file' | 'skill' | 'folder';

export interface CityNode {
  id: string;
  name: string;
  kind: NodeKind;
  /** caminho real no disco — vazio para skills sintéticas (Lei I) */
  sourcePath: string;
  /** posição relativa ao centro da plataforma, em unidades de mundo */
  offset: [number, number];
  footprint: number;
  /** altura deriva de peso estrutural (tamanho/nº de dependentes), nunca de estética (Lei IV) */
  height: number;
  state: EntityState;
  /** nº de janelas acesas = atividade recente; alimenta a textura emissiva */
  activity: number;
  /** quantos arquivos um prédio agregado resume; ausente em prédios de arquivo único */
  containedFiles?: number;
  /** ISO 8601 da última modificação; alimenta o feed de atividade (ordenação por tempo) */
  modifiedAt?: string;
  /** o que este arquivo é (Lei X, canal matéria). Ver domain/classes.ts */
  classe: Classe;
}

export interface City {
  id: string;
  name: string;
  status: ProjectStatus;
  sourcePath: string;
  /** centro da plataforma no plano XZ */
  position: [number, number];
  /** meia-largura da plataforma quadrada */
  radius: number;
  /** cor de acento da cidade inteira (Lei X, canal LUZ) — cyan = normal, âmbar = em andamento */
  accent: 'cyan' | 'amber';
  /**
   * O que esta cidade é (Lei X, canal MATÉRIA). Independente do estado: uma cidade de sistema
   * pode estar ativa, e uma de trabalho pode estar arquivada. São perguntas diferentes.
   */
  classe: Classe;
  /** 0..5 — peso na atenção. Ordena listas e decide o brilho da plataforma. */
  nivel: number;
  /** mexer aqui pede confirmação (Lei XIX) */
  protegido: boolean;
  /** por que caiu nesta classe — a inferência precisa ser auditável (Lei II) */
  motivoClasse: string;
  /**
   * Assinatura da FORMA construída: muda se, e só se, a geometria mudaria.
   *
   * Existe por causa de uma medição. Durante a varredura, cada lote produz um mundo novo com
   * arrays novos — e `useMemo(..., [city.nodes])` via identidade de array, então TODAS as
   * cidades tinham a geometria fundida refeita a cada lote. Com 179 cidades isso é meio
   * segundo de trabalho na thread da interface, repetido a cada segundo.
   *
   * Comparando a assinatura, só a cidade que realmente cresceu paga o recálculo.
   */
  shape: string;
  fileCount: number;
  /** volume onde a cidade mora; ausente no mundo de exemplo */
  territoryId?: string;
  /** vazão exibida no painel FLUXO DE DADOS, em MB/s */
  dataRate: number;
  /** ISO 8601 da modificação mais recente dentro dela; ausente quando nada tem data legível */
  modifiedAt?: string;
  /**
   * Soma dos bytes dos prédios.
   *
   * ⚠️ É APROXIMAÇÃO por construção: numa cidade agregada, cada prédio-pasta já traz o total
   * da subárvore, então a soma bate; numa cidade truncada pelo teto de prédios, falta o que
   * não virou prédio. Serve para ordenar e comparar, não para afirmar "esta pasta ocupa X".
   */
  approxBytes: number;
  nodes: CityNode[];
}

/**
 * Conexão entre duas cidades.
 *
 * `kind` existe por causa da Lei II: relação INFERIDA tem que ser distinguível de relação
 * confirmada. `dependency` sai de um manifesto que o projeto declarou (package.json, Cargo.toml);
 * `neighbor` é dedução nossa a partir da árvore de diretórios — verdadeira, mas de outra
 * natureza. Renderizar as duas iguais faria o mapa afirmar mais do que sabe.
 */
export type LinkKind = 'dependency' | 'neighbor';

export interface CityLink {
  id: string;
  from: string;
  to: string;
  kind: LinkKind;
  state: 'ACTIVE' | 'IDLE';
  /** 0..1 — progresso da transferência exibido no HUD */
  transfer: number;
}

export interface CitySelection {
  cityId: string;
  nodeId?: string;
}
