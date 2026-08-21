import { useEffect } from 'react';
import { Canvas } from '@react-three/fiber';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import { Ground } from '../3d/world/Ground';
import { CityPlatform } from '../3d/city/CityPlatform';
import { Connection } from '../3d/links/Connection';
import { Roads } from '../3d/links/Roads';
import { Antennas } from '../3d/props/Antennas';
import { Traffic } from '../3d/props/Traffic';
import { IsoRig } from '../3d/camera/IsoRig';
import { Diagnostics } from '../3d/world/Diagnostics';
import { TerritoryBorder } from '../3d/world/TerritoryBorder';
import { Hud } from '../components/Hud';
import { PALETTE } from '../domain/cityColors';
import { SelectionProvider, useSelection } from '../state/selection';
import { SettingsProvider, useSettings } from '../state/settings';
import { WorldProvider, useWorld } from '../state/world';
import { ViewportProbe, ViewportProvider } from '../state/viewport';

// Posição inicial = direção isométrica * distância (mesma constante do IsoRig).
const START = 90 / Math.sqrt(3);

// O mundo saiu do escopo de módulo e virou estado (ver state/world.tsx): indexar disco real
// precisa poder trocá-lo. A fusão de geometria continua acontecendo uma vez por mundo, não
// por render — o WorldProvider só emite um objeto novo quando a indexação termina.
const search = typeof window === 'undefined' ? '' : window.location.search;
const diagnostics = new URLSearchParams(search).has('diag');

function Scene() {
  const { clear, selection } = useSelection();
  const world = useWorld();
  const { settings } = useSettings();

  return (
    <Canvas
      orthographic
      /**
       * `near` NEGATIVO, de propósito.
       *
       * Numa câmera ortográfica o plano de corte é uma fatia, não um cone — e com `near: 0.1`
       * a fatia começava logo à frente da câmera. O chão é infinito e sobe na direção dela, de
       * modo que a parte mais próxima cruzava esse plano e era CORTADA: com o zoom afastado
       * aparecia uma faixa preta reta na metade de baixo da tela, que parecia "o cenário
       * acabou". Alargar a fatia para trás resolve sem custo — em ortográfica não há perda de
       * precisão de profundidade por distância, ela é linear.
       */
      camera={{ position: [START, START, START], zoom: 17, near: -2000, far: 4000 }}
      // Só limpa a seleção quando o clique foi no canvas de verdade. Os cards das cidades são
      // DOM (drei/Html) sobre o mesmo container, e o evento borbulha até aqui — sem esta
      // guarda, clicar em ABRIR selecionava a cidade e o `clear` logo em seguida desfazia,
      // fazendo o card parecer inerte.
      onPointerMissed={(e) => {
        if ((e.target as HTMLElement | null)?.tagName === 'CANVAS') clear();
      }}
      gl={{ antialias: true }}
      dpr={[1, 2]}
    >
      <color attach="background" args={[PALETTE.void]} />
      {/* Névoa fecha o horizonte. Sem ela, a malha infinita denuncia que é um plano. */}
      <fog attach="fog" args={[PALETTE.void, 70, 190]} />

      {/* Luz quase inexistente de propósito: neste mundo, tudo que se vê é emissão própria.
          A ambiente só existe pra que superfícies não-emissivas não virem silhueta chapada. */}
      <ambientLight intensity={0.35} color="#2a4a68" />
      <directionalLight position={[20, 40, 15]} intensity={0.28} color="#5f8fc7" />

      <Ground />
      <Antennas />
      <Traffic cities={world.cities} />

      {/* Fronteiras dos volumes. Desenhadas ANTES das cidades para ficarem por baixo no
          empilhamento de transparência — fronteira é chão, não teto. */}
      {settings.showBorders &&
        world.bounds.map((bounds) => {
          const info = world.territories.find((t) => t.id === bounds.id);
          return (
            <TerritoryBorder
              key={bounds.id}
              bounds={bounds}
              label={info?.id ?? bounds.id}
              usage={info?.usage}
            />
          );
        })}

      {/* Estradas de vizinhança: muitas, estáticas, fundidas em 2 objetos de desenho. */}
      <Roads
        links={world.links.filter((l) => l.kind === 'neighbor')}
        cities={world.cities}
        selectedCityId={selection?.cityId ?? null}
      />

      {/* Dependências declaradas: poucas e ANIMADAS (pulso, halo), então continuam individuais. */}
      {world.links
        .filter((l) => l.kind === 'dependency')
        .map((link) => {
          const from = world.cities.find((c) => c.id === link.from);
          const to = world.cities.find((c) => c.id === link.to);
          if (!from || !to) return null;
          return (
            <Connection
              key={link.id}
              link={link}
              from={from}
              to={to}
              // Com algo selecionado, conexões alheias recuam — mas não somem (Lei II).
              dimmed={selection !== null && selection.cityId !== from.id && selection.cityId !== to.id}
            />
          );
        })}

      {world.cities.map((city) => (
        <CityPlatform key={city.id} city={city} />
      ))}

      <IsoRig cities={world.cities} bounds={world.bounds} />
      <ViewportProbe />
      {diagnostics && <Diagnostics />}

      <EffectComposer>
        {/* O bloom é o material da cidade inteira, não um enfeite: é ele que transforma
            arestas de 1px em luz com volume. luminanceThreshold baixo porque quase tudo aqui
            é escuro — se cortar alto, só os pulsos brilham e o resto vira desenho técnico. */}
        <Bloom
          intensity={2.4}
          luminanceThreshold={0.05}
          luminanceSmoothing={0.85}
          mipmapBlur
          radius={0.72}
        />
      </EffectComposer>
    </Canvas>
  );
}

function Shell() {
  const { cities } = useWorld();
  const { clear } = useSelection();

  // Trocar de mundo invalida a seleção: o id apontava para uma cidade que não existe mais, e
  // o IsoRig ficaria tentando enquadrar um alvo ausente.
  useEffect(() => {
    clear();
  }, [cities, clear]);

  return (
    <div className="app-root">
      <Scene />
      <Hud />
    </div>
  );
}

export function App() {
  // SettingsProvider por fora: o WorldProvider lê as preferências (quais volumes indexar), e
  // um provider não pode consumir contexto de quem está abaixo dele.
  return (
    <SettingsProvider>
      <WorldProvider>
        <SelectionProvider>
          <ViewportProvider>
            <Shell />
          </ViewportProvider>
        </SelectionProvider>
      </WorldProvider>
    </SettingsProvider>
  );
}
