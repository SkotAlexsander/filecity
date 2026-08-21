import { useMemo } from 'react';
import { Line } from '@react-three/drei';
import type { City, CityLink } from '../../domain/city';
import { PALETTE } from '../../domain/cityColors';
import { buildLinkPath } from './linkPath';

interface Props {
  links: CityLink[];
  cities: City[];
  /** cidade em foco; suas estradas ficam acesas e o resto recua (Lei II — nunca somem) */
  selectedCityId: string | null;
}

/**
 * ESTRADAS DE VIZINHANÇA, todas em DOIS objetos de desenho.
 *
 * Cada estrada nasceu como um `<Connection>` próprio, e a medição mostrou o preço: 120 cidades
 * viravam **773 draw calls**, contra as ~2 por cidade que a fusão de geometria dos prédios
 * garante. Uma malha de ruas que custa mais que a cidade inteira inverte a prioridade — e este
 * projeto já tinha decidido que draw call é a métrica que importa.
 *
 * Fundir é seguro justamente porque estrada de vizinhança **não anima**: não tem pulso, não tem
 * halo, não tem estado de tráfego. O único estado é "ligada à seleção ou não" — e isso são dois
 * grupos, logo dois objetos. Dependências declaradas continuam individuais, porque essas de
 * fato animam.
 */
export function Roads({ links, cities, selectedCityId }: Props) {
  const { destaque, resto } = useMemo(() => {
    const porId = new Map(cities.map((c) => [c.id, c]));
    const destaque: Array<[number, number, number]> = [];
    const resto: Array<[number, number, number]> = [];

    for (const link of links) {
      const from = porId.get(link.from);
      const to = porId.get(link.to);
      if (!from || !to) continue;

      const ligadaAoFoco =
        selectedCityId !== null && (link.from === selectedCityId || link.to === selectedCityId);
      const alvo = ligadaAoFoco ? destaque : resto;

      // `segments` desenha PARES independentes, então uma rota de N pontos vira N-1 pares.
      // Sem essa expansão, o traço saltaria do fim de uma estrada para o início da próxima.
      const caminho = buildLinkPath(from, to);
      for (let i = 0; i < caminho.length - 1; i += 1) {
        const a = caminho[i];
        const b = caminho[i + 1];
        alvo.push([a.x, a.y, a.z], [b.x, b.y, b.z]);
      }
    }

    return { destaque, resto };
  }, [links, cities, selectedCityId]);

  const houveSelecao = selectedCityId !== null;

  return (
    <group>
      {resto.length > 0 && (
        <Line
          points={resto}
          segments
          color={PALETTE.white}
          lineWidth={1.3}
          transparent
          opacity={houveSelecao ? 0.08 : 0.38}
        />
      )}
      {destaque.length > 0 && (
        <Line
          points={destaque}
          segments
          color={PALETTE.white}
          lineWidth={1.8}
          transparent
          opacity={0.72}
        />
      )}
    </group>
  );
}
