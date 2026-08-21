import { useWorld } from '../../state/world';
import { IconFolder } from './icons';

/**
 * Controle de indexação de disco.
 *
 * Fica junto da marca, e não na sidebar, porque não é uma "seção" do app: é a troca da fonte
 * de verdade do mundo inteiro. Colocá-lo entre PROJETOS e ARQUIVOS sugeriria que é mais uma
 * tela, quando na prática ele redesenha tudo que está na tela.
 */
export function IndexButton() {
  const { canIndex, native, scan, fromDisk, label, indexDirectory, indexDisks, cancelScan, resetToSample } = useWorld();

  // Empacotado: lê todos os volumes. Web: pede uma pasta, porque o navegador não dá acesso ao
  // disco inteiro nem deveria dar.
  const start = native ? indexDisks : indexDirectory;

  if (scan.phase === 'scanning') {
    return (
      <div className="hud-index hud-index-busy" role="status">
        <span className="hud-index-pulse" />
        <span className="hud-index-text">
          <strong>LENDO DISCO</strong>
          {/* Contagem e não porcentagem: não dá para saber o total antes de terminar, e uma
              barra que inventa progresso mente sobre quanto falta. */}
          <em>{scan.currentPath || `${scan.filesFound.toLocaleString('pt-BR')} arquivos`}</em>
        </span>
        {/* Varredura de disco inteiro leva minutos. Prender o usuário nela até o fim seria
            pior que não ter a função. */}
        <button type="button" className="hud-index-reset" onClick={cancelScan} title="Cancelar">
          ✕
        </button>
      </div>
    );
  }

  if (scan.phase === 'error') {
    return (
      <button type="button" className="hud-index hud-index-error" onClick={start}>
        <span className="hud-index-text">
          <strong>FALHOU</strong>
          <em>{scan.message}</em>
        </span>
      </button>
    );
  }

  if (fromDisk) {
    return (
      <div className="hud-index hud-index-live">
        <span className="hud-index-text">
          <strong>{label.toUpperCase()}</strong>
          <em>indexado do disco</em>
        </span>
        <button type="button" className="hud-index-reset" onClick={resetToSample} title="Voltar ao mundo de exemplo">
          ✕
        </button>
      </div>
    );
  }

  if (!canIndex) {
    return (
      <div className="hud-index hud-index-off" title="Requer Chrome ou Edge">
        <IconFolder />
        <span className="hud-index-text">
          <strong>INDEXAR</strong>
          <em>indisponível</em>
        </span>
      </div>
    );
  }

  return (
    <button type="button" className="hud-index" onClick={start}>
      <IconFolder />
      <span className="hud-index-text">
        <strong>{native ? 'INDEXAR DISCOS' : 'INDEXAR PASTA'}</strong>
        <em>{native ? 'todos os volumes' : 'ler disco real'}</em>
      </span>
    </button>
  );
}
