import type { City, CityLink } from './city';
import type { TerritoryBounds } from './layout';
import { buildWorld } from './indexing';
import { SAMPLE_NOW, makeStressIndex, sampleProjects } from './sampleIndex';

/**
 * Decide qual mundo carregar.
 *
 * `?carga=12x150` monta 12 projetos de 150 arquivos para medir custo de renderização. Fica
 * atrás de query string, e não de uma variável de build, porque o ponto é poder medir contra o
 * MESMO bundle de produção que vai para o usuário — um build separado mediria outra coisa.
 */
export function loadWorld(search = ''): { cities: City[]; links: CityLink[]; bounds: TerritoryBounds[]; label: string } {
  const params = new URLSearchParams(search);
  const carga = params.get('carga');

  if (carga) {
    const match = /^(\d+)x(\d+)$/.exec(carga);
    if (match) {
      const projects = Number(match[1]);
      const files = Number(match[2]);
      const world = buildWorld(makeStressIndex(projects, files), SAMPLE_NOW);
      return { ...world, label: `carga: ${projects} projetos × ${files} arquivos` };
    }
  }

  const world = buildWorld(sampleProjects, SAMPLE_NOW);
  return { ...world, label: 'exemplo' };
}
