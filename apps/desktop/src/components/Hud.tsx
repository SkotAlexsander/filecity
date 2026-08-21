import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { deriveActivity, sampleResources } from '../domain/telemetry';
import { SAMPLE_NOW } from '../domain/sampleIndex';
import { readResources } from '../platform/fileOps';
import { isNative } from '../platform/nativeDisk';
import { useSelection } from '../state/selection';
import { useWorld } from '../state/world';
import { ConnectionPanel, SystemPanel, ViewControls } from './hud/BottomPanels';
import { ActivityPanel, DataFlowPanel, LegendPanel } from './hud/RightPanels';
import { BrowseView } from './hud/BrowseView';
import { ExplorerView } from './hud/ExplorerView';
import { FileInspector } from './hud/FileInspector';
import { SettingsView } from './hud/SettingsView';
import { Sidebar, type ViewId } from './hud/Sidebar';
import { TopBar } from './hud/TopBar';

// Camada 2D sobre a cena. Regra que atravessa todo o CSS: a raiz do HUD não intercepta
// ponteiro; só controles reais reativam. Sem isso os painéis comeriam o arraste da câmera nas
// bordas da tela, que é justamente onde eles ficam.
export function Hud() {
  const [view, setView] = useState<ViewId>('cidade');
  /**
   * Pasta em que a sessão de arquivos deve abrir.
   *
   * Existe para a busca do topo poder dizer "abra ALI". Sem isso, achar um arquivo pelo
   * `Ctrl+K` levava a câmera até o prédio 3D e parava aí — você encontrava o arquivo e ganhava
   * um prédio, não a pasta onde dá para mexer nele.
   */
  const [caminhoInicial, setCaminhoInicial] = useState<string | null>(null);
  const { selection, clear, recenter } = useSelection();
  const { cities, links, fromDisk, reindex, scan, territories } = useWorld();

  /** Terminal já aberto ao entrar na sessão (vem da ficha da cidade). */
  const [terminalInicial, setTerminalInicial] = useState(false);

  const abrirPasta = useCallback((caminho: string) => {
    setTerminalInicial(false);
    setCaminhoInicial(caminho);
    setView('arquivos');
  }, []);

  // A ficha da cidade vive dentro da cena 3D e pede um terminal na raiz do projeto. Evento no
  // `window` em vez de callback atravessando a árvore do three.js até lá.
  useEffect(() => {
    function aoPedirTerminal(evento: Event) {
      const { path } = (evento as CustomEvent).detail as { path: string };
      if (!path) return;
      setTerminalInicial(true);
      setCaminhoInicial(path);
      setView('arquivos');
    }
    window.addEventListener('filecity:terminal', aoPedirTerminal);
    return () => window.removeEventListener('filecity:terminal', aoPedirTerminal);
  }, []);

  /**
   * Reenquadra UMA vez quando a varredura termina.
   *
   * Durante a leitura, a câmera respeita quem está navegando (ver `userMoved` no IsoRig) — sem
   * isso cada lote de arquivos arrancava o mapa da mão do usuário. O efeito colateral aparecia
   * no fim: os volumes são lidos em série, então o mundo cresce muito depois do primeiro
   * enquadramento, e quem tivesse tocado na câmera terminava com metade das cidades fora da
   * tela, por baixo dos painéis. O fim da varredura é o momento seguro de reenquadrar: o
   * mundo parou de mudar e ninguém está no meio de um gesto.
   */
  const varrendo = scan.phase === 'scanning';
  const estavaVarrendo = useRef(false);
  useEffect(() => {
    if (estavaVarrendo.current && !varrendo && fromDisk) recenter();
    estavaVarrendo.current = varrendo;
  }, [varrendo, fromDisk, recenter]);

  // Mundo de exemplo tem instante congelado para os screenshots não mudarem de cor com o
  // passar dos dias; disco real tem que usar o relógio de verdade, senão todo arquivo recém
  // salvo apareceria como antigo.
  // 40 e não 5: o painel mostra 5, mas "VER TODAS" precisa ter o que mostrar. Derivar 5 e
  // depois oferecer um botão de expandir seria a mesma promessa vazia do botão desabilitado
  // que ele substituiu.
  const activity = useMemo(
    () => deriveActivity(cities, fromDisk ? Date.now() : SAMPLE_NOW, 40),
    [cities, fromDisk],
  );

  const activeLink = links.find((l) => l.state === 'ACTIVE') ?? null;
  const linkFrom = activeLink ? cities.find((c) => c.id === activeLink.from) : null;
  const linkTo = activeLink ? cities.find((c) => c.id === activeLink.to) : null;

  const selectedCity = selection ? cities.find((c) => c.id === selection.cityId) : null;
  const selectedNode =
    selectedCity && selection?.nodeId
      ? selectedCity.nodes.find((n) => n.id === selection.nodeId)
      : null;

  const resources = useLiveResources();

  // Arquivo renomeado ou excluído deixa de existir com o nome que a cidade desenhou. Manter a
  // seleção apontaria para um prédio fantasma; o mundo é remontado a partir do disco.
  const handleInvalidated = useCallback(() => {
    clear();
    void reindex();
  }, [clear, reindex]);

  // PROJETOS e ARQUIVOS abrem a SESSÃO de exploração (tela cheia, navegação de pastas como no
  // explorador do sistema). As outras views seguem como painel lateral: são recortes de leitura,
  // não lugares onde se trabalha.
  const explorando = view === 'projetos' || view === 'arquivos';
  const browsing = !explorando && view !== 'cidade' && view !== 'config';

  return (
    <div className="hud-root">
      <TopBar onAbrirPasta={abrirPasta} />
      <Sidebar
        active={view}
        onChange={(v) => {
          // Trocar de item pelo menu recomeça do zero. Sem isto, voltar a PROJETOS depois de
          // uma busca reabriria na pasta da busca, sem ninguém ter pedido.
          setCaminhoInicial(null);
          setView(v);
        }}
      />

      {explorando && (
        <ExplorerView
          // A chave inclui o caminho pedido: buscar de novo, com a sessão já aberta, tem que
          // remontar a sessão na pasta nova em vez de ficar onde estava.
          key={`${view}:${caminhoInicial ?? ''}`}
          cities={cities}
          territories={territories}
          fromDisk={fromDisk}
          caminhoInicial={caminhoInicial}
          terminalInicial={terminalInicial}
          modo={view === 'arquivos' ? 'discos' : 'projetos'}
          onClose={() => {
            setCaminhoInicial(null);
            setTerminalInicial(false);
            setView('cidade');
          }}
        />
      )}

      <div className="hud-column hud-column-right">
        <ActivityPanel events={activity} />
        <DataFlowPanel cities={cities} />
        <LegendPanel cities={cities} />
      </div>

      {/* A coluna esquerda e os controles de câmera saem de cena durante a sessão de pastas:
          ocupam exatamente a mesma faixa e, sendo posteriores no DOM, apareciam POR CIMA da
          lista de arquivos. E numa sessão de arquivos eles não servem para nada. */}
      <div className="hud-column hud-column-left" hidden={explorando}>
        {browsing && (
          <BrowseView
            view={view}
            cities={cities}
            links={links}
            onClose={() => setView('cidade')}
          />
        )}
        {view === 'config' && <SettingsView onClose={() => setView('cidade')} />}

        {/* Painel do prédio. Só existe quando um prédio está selecionado — no nível de cidade,
            o card ancorado já diz tudo que este painel diria. */}
        {selectedNode && selectedCity && (
          <FileInspector
            key={selectedNode.id}
            city={selectedCity}
            node={selectedNode}
            onInvalidated={handleInvalidated}
          />
        )}
        <SystemPanel resources={resources} />
      </div>

      {activeLink && linkFrom && linkTo && (
        <ConnectionPanel link={activeLink} from={linkFrom} to={linkTo} />
      )}

      {!explorando && <ViewControls cities={cities} />}
    </div>
  );
}

/**
 * Recursos do sistema medidos de verdade, quando há host para medir.
 *
 * O painel mostrava números fixos vindos de `sampleResources`. Um medidor que não mede é pior
 * que um ausente: ele afirma. No navegador não há como ler CPU do host, então os valores de
 * exemplo continuam — mas ali eles são visivelmente parte do mundo de exemplo.
 */
function useLiveResources() {
  const [live, setLive] = useState<typeof sampleResources | null>(null);

  useEffect(() => {
    if (!isNative()) return;
    let vivo = true;

    async function amostrar() {
      try {
        const r = await readResources();
        if (!vivo) return;
        setLive([
          { id: 'cpu', label: 'CPU', percent: r.cpu ?? 0 },
          { id: 'ram', label: 'RAM', percent: r.ram ?? 0 },
          { id: 'disco', label: 'DISCO', percent: r.disco ?? 0 },
        ]);
      } catch {
        // Host fora do ar não deve derrubar o HUD: os valores anteriores continuam na tela.
      }
    }

    void amostrar();
    // 2s: rápido o bastante para parecer vivo, lento o bastante para não competir com a
    // varredura de disco pela mesma thread do servidor.
    const timer = window.setInterval(amostrar, 2000);
    return () => {
      vivo = false;
      window.clearInterval(timer);
    };
  }, []);

  return live ?? sampleResources;
}
