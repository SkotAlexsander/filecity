import type { NodeKind } from './city';
// Telemetria exibida no HUD. Hoje é sintética; quando a camada Tauri entrar, `ActivityEvent`
// vem do watcher de filesystem (doc 06) e `SystemResource` do host via IPC.
//
// Os tipos já existem separados do resto do domínio de propósito: cidade e prédio descrevem
// ESTRUTURA (o que existe), telemetria descreve FLUXO (o que aconteceu agora). Misturar os
// dois faria o painel de atividade forçar re-render da cena inteira a cada evento.

export type ActivityKind = 'file' | 'update' | 'skill' | 'link';

export interface ActivityEvent {
  id: string;
  kind: ActivityKind;
  /** texto já montado — a formatação é responsabilidade de quem emite o evento */
  label: string;
  cityId: string;
  /** minutos atrás; o HUD formata */
  minutesAgo: number;
}

export interface SystemResource {
  id: string;
  label: string;
  /** 0..100 */
  percent: number;
}


export const sampleResources: SystemResource[] = [
  { id: 'cpu', label: 'CPU', percent: 34 },
  { id: 'ram', label: 'RAM', percent: 62 },
  { id: 'disco', label: 'DISCO', percent: 71 },
  { id: 'rede', label: 'REDE', percent: 82 },
];

/** Quantos dias a sparkline do topo cobre. Um por ponto. */
export const DIAS_DA_SERIE = 16;

const DIA_MS = 86_400_000;

export interface Atividade {
  /** um ponto por dia, 0..1, normalizado pelo dia mais movimentado da janela */
  serie: number[];
  /** % dos projetos com alguma modificação nos últimos 7 dias */
  percentual: number;
  /** arquivos modificados no dia mais movimentado — o que o pico da série vale */
  pico: number;
  /** false quando não há data legível em lugar nenhum: aí não se afirma nada */
  medido: boolean;
}

const VAZIA: Atividade = {
  serie: new Array(DIAS_DA_SERIE).fill(0),
  percentual: 0,
  pico: 0,
  medido: false,
};

/**
 * ATIVIDADE DO TOPO — medida do índice, não inventada.
 *
 * Antes isto era um array de dezesseis constantes terminando em `0.81`. O resultado: a tela
 * dizia "ATIVIDADE 81%" em qualquer máquina, para sempre, com a mesma curva — enquanto este
 * mesmo projeto escreve, em `Hud.tsx`, que *um medidor que não mede é pior que um ausente,
 * porque ele afirma*.
 *
 * Agora são duas leituras, e cada uma responde uma pergunta que dá para conferir:
 *
 * - **a curva**: arquivos modificados por dia nos últimos 16 dias, normalizada pelo pico.
 *   Diz o RITMO — se a semana foi mais cheia que a anterior.
 * - **o número**: quantos por cento dos projetos tiveram alguma modificação nos últimos
 *   7 dias. Diz a EXTENSÃO — se o trabalho está espalhado ou concentrado num canto.
 *
 * Normalizar pelo pico é escolha deliberada: em valor absoluto, um dia de `npm install` (30
 * mil arquivos) achataria todo o resto da série em zero e a curva pararia de informar.
 */
export function deriveActivitySeries(
  cities: Array<{ nodes: Array<{ modifiedAt?: string }> }>,
  now: number,
): Atividade {
  if (cities.length === 0) return VAZIA;

  const baldes = new Array<number>(DIAS_DA_SERIE).fill(0);
  let comData = 0;
  let projetosRecentes = 0;

  for (const city of cities) {
    let recente = false;
    for (const node of city.nodes) {
      if (!node.modifiedAt) continue;
      const t = Date.parse(node.modifiedAt);
      if (Number.isNaN(t)) continue;
      comData += 1;

      const diasAtras = Math.floor((now - t) / DIA_MS);
      if (diasAtras >= 0 && diasAtras < DIAS_DA_SERIE) {
        // Índice invertido: o último ponto da série é HOJE, que é o lado para onde o olho vai.
        baldes[DIAS_DA_SERIE - 1 - diasAtras] += 1;
      }
      if (diasAtras >= 0 && diasAtras < 7) recente = true;
    }
    if (recente) projetosRecentes += 1;
  }

  if (comData === 0) return VAZIA;

  const pico = Math.max(...baldes);
  return {
    serie: pico > 0 ? baldes.map((n) => n / pico) : baldes,
    percentual: Math.round((projetosRecentes / cities.length) * 100),
    pico,
    medido: true,
  };
}

export function formatAgo(minutes: number): string {
  if (minutes < 60) return `${minutes}m atrás`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h atrás`;
  return `${Math.floor(hours / 24)}d atrás`;
}

/**
 * Deriva o feed a partir dos prédios mais recentemente tocados do mundo.
 *
 * Substitui a lista fixa: um feed escrito à mão sobrevive a qualquer mudança de dados sem
 * reclamar, e passa a mentir em silêncio no instante em que o mundo carregado é outro — foi
 * exatamente o que aconteceu no teste de carga, com o feed citando projetos inexistentes.
 */
export function deriveActivity(
  cities: Array<{
    id: string;
    name: string;
    nodes: Array<{ name: string; kind: NodeKind; state: string; modifiedAt?: string }>;
  }>,
  now: number,
  limit = 5,
): ActivityEvent[] {
  const candidates = cities.flatMap((city) =>
    city.nodes
      .filter((node) => node.modifiedAt)
      .map((node) => {
        const at = Date.parse(node.modifiedAt as string);
        const kind: ActivityKind =
          node.kind === 'skill' ? 'skill' : node.state === 'CHANGED' ? 'update' : 'file';
        const verb =
          kind === 'skill'
            ? 'Skill atualizada'
            : node.state === 'CHANGED'
              ? 'Alteração'
              : node.state === 'CONFLICT'
                ? 'Conflito'
                : 'Arquivo tocado';

        return {
          id: `${city.id}:${node.name}`,
          kind,
          label: `${verb}: ${node.name} em ${city.name}`,
          cityId: city.id,
          minutesAgo: Math.max(1, Math.round((now - at) / 60_000)),
        } satisfies ActivityEvent;
      }),
  );

  return candidates.sort((a, b) => a.minutesAgo - b.minutesAgo).slice(0, limit);
}
