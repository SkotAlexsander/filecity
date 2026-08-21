import { useCallback, useEffect, useRef, useState } from 'react';
import type { City, CityNode } from '../../domain/city';
import {
  createEntry,
  type FileContent,
  openWithSystem,
  readPath,
  renamePath,
  revealInExplorer,
  saveFile,
  trashPath,
} from '../../platform/fileOps';
import { isNative } from '../../platform/nativeDisk';

interface Props {
  city: City;
  node: CityNode;
  /** chamado quando o arquivo deixou de existir com o nome atual (renomeado/excluído) */
  onInvalidated: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

type Confirmacao =
  | null
  | { acao: 'excluir' }
  | { acao: 'renomear'; valor: string }
  | { acao: 'criar'; valor: string; tipo: 'file' | 'folder' };

/**
 * Inspetor de arquivo: vê, edita, salva e opera.
 *
 * Antes daqui o painel era só leitura de metadados — mostrava o caminho e parava. Agora o
 * ciclo fecha: ver o conteúdo, mexer nele e devolver ao disco sem sair da cidade.
 *
 * Duas regras que não são estéticas:
 *  - **Só edita o que dá para salvar de volta inteiro.** Arquivo em latin-1 abre para leitura
 *    mas não para escrita: salvar reconverteria para utf-8 e mudaria bytes que o usuário nunca
 *    viu.
 *  - **Excluir e renomear pedem confirmação no próprio painel** (Lei XIX). A exclusão vai para
 *    a lixeira, então existe caminho de volta — mas o clique errado ainda tira o arquivo do
 *    lugar, e isso merece um segundo de atrito.
 */
export function FileInspector({ city, node, onInvalidated }: Props) {
  const [conteudo, setConteudo] = useState<FileContent | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmacao, setConfirmacao] = useState<Confirmacao>(null);

  const nativo = isNative();
  const path = node.sourcePath;

  // Guarda o path pedido para descartar resposta de um arquivo que não é mais o selecionado.
  // Sem isso, clicar rápido em dois prédios pode fazer a resposta lenta do primeiro sobrescrever
  // o conteúdo do segundo — e o painel passaria a mostrar um arquivo com o cabeçalho de outro.
  const pedidoAtual = useRef(path);

  const carregar = useCallback(async () => {
    if (!nativo || !path) return;
    pedidoAtual.current = path;
    setCarregando(true);
    setErro(null);
    setRascunho(null);
    setAviso(null);
    setConfirmacao(null);

    try {
      const resultado = await readPath(path);
      if (pedidoAtual.current !== path) return;
      setConteudo(resultado);
    } catch (e) {
      if (pedidoAtual.current !== path) return;
      setErro(e instanceof Error ? e.message : 'falha ao ler');
      setConteudo(null);
    } finally {
      if (pedidoAtual.current === path) setCarregando(false);
    }
  }, [path, nativo]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const editavel =
    conteudo?.kind === 'file' && conteudo.readable && conteudo.editable && rascunho !== null;
  const alterado =
    editavel && conteudo.kind === 'file' && conteudo.readable && rascunho !== conteudo.content;

  async function salvar() {
    if (!alterado || rascunho === null) return;
    setSalvando(true);
    setErro(null);
    try {
      await saveFile(path, rascunho);
      // O aviso vem DEPOIS de recarregar: `carregar()` zera aviso/erro no início, então
      // avisar antes fazia a confirmação sumir no mesmo instante em que era criada — salvar
      // funcionava e parecia não ter feito nada.
      await carregar();
      setAviso('salvo');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'falha ao salvar');
    } finally {
      setSalvando(false);
    }
  }

  async function acao(fn: () => Promise<void>, mensagem: string, invalida = false) {
    setErro(null);
    try {
      await fn();
      setAviso(mensagem);
      if (invalida) onInvalidated();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'falha');
    }
  }

  const titulo =
    node.kind === 'folder' ? 'PASTA' : node.kind === 'skill' ? 'SKILL' : 'ARQUIVO';

  return (
    <section className="hud-card hud-inspect">
      <h3 className="hud-card-title">{titulo}</h3>
      <p className="hud-inspect-name">{node.name}</p>

      <dl className="hud-inspect-rows">
        <div>
          <dt>PROJETO</dt>
          <dd>{city.name}</dd>
        </div>
        <div>
          <dt>ESTADO</dt>
          <dd>{node.state}</dd>
        </div>
        {node.containedFiles !== undefined && (
          <div>
            <dt>CONTÉM</dt>
            <dd>{node.containedFiles.toLocaleString('pt-BR')} arquivos</dd>
          </div>
        )}
        {conteudo?.kind === 'file' && conteudo.size_bytes !== undefined && (
          <div>
            <dt>TAMANHO</dt>
            <dd>{formatBytes(conteudo.size_bytes)}</dd>
          </div>
        )}
        <div>
          <dt>CAMINHO</dt>
          <dd className="hud-inspect-path">{path}</dd>
        </div>
      </dl>

      {/* No navegador não existe caminho absoluto — dizer isso é melhor que oferecer botões
          que sempre falhariam. */}
      {!nativo && (
        <p className="hud-inspect-note">
          Abrir e editar exigem o aplicativo — no navegador o caminho real não é acessível.
        </p>
      )}

      {nativo && (
        <>
          <div className="hud-inspect-actions">
            <button type="button" onClick={() => void acao(() => openWithSystem(path), 'aberto')}>
              ABRIR
            </button>
            <button
              type="button"
              onClick={() => void acao(() => revealInExplorer(path), 'revelado')}
            >
              NA PASTA
            </button>
            <button
              type="button"
              onClick={() => setConfirmacao({ acao: 'renomear', valor: node.name })}
            >
              RENOMEAR
            </button>
            <button
              type="button"
              className="hud-inspect-danger"
              onClick={() => setConfirmacao({ acao: 'excluir' })}
            >
              EXCLUIR
            </button>
            <button
              type="button"
              onClick={() =>
                void acao(async () => {
                  await navigator.clipboard.writeText(path);
                }, 'caminho copiado')
              }
            >
              COPIAR CAMINHO
            </button>
            <button
              type="button"
              onClick={() => setConfirmacao({ acao: 'criar', valor: '', tipo: 'file' })}
            >
              NOVO AQUI
            </button>
          </div>

          {confirmacao?.acao === 'renomear' && (
            <form
              className="hud-inspect-confirm"
              onSubmit={(e) => {
                e.preventDefault();
                const nome = confirmacao.valor.trim();
                if (!nome || nome === node.name) return setConfirmacao(null);
                setConfirmacao(null);
                void acao(async () => {
                  await renamePath(path, nome);
                }, 'renomeado', true);
              }}
            >
              <input
                autoFocus
                value={confirmacao.valor}
                onChange={(e) => setConfirmacao({ acao: 'renomear', valor: e.target.value })}
                aria-label="Novo nome"
              />
              <button type="submit">OK</button>
              <button type="button" onClick={() => setConfirmacao(null)}>
                ✕
              </button>
            </form>
          )}

          {confirmacao?.acao === 'criar' && (
            <form
              className="hud-inspect-confirm"
              onSubmit={(e) => {
                e.preventDefault();
                const nome = confirmacao.valor.trim();
                if (!nome) return setConfirmacao(null);
                const tipo = confirmacao.tipo;
                setConfirmacao(null);
                void acao(async () => {
                  await createEntry(path, nome, tipo);
                }, tipo === 'folder' ? 'pasta criada' : 'arquivo criado', true);
              }}
            >
              <select
                value={confirmacao.tipo}
                onChange={(e) =>
                  setConfirmacao({
                    acao: 'criar',
                    valor: confirmacao.valor,
                    tipo: e.target.value as 'file' | 'folder',
                  })
                }
                aria-label="Tipo"
              >
                <option value="file">arquivo</option>
                <option value="folder">pasta</option>
              </select>
              <input
                autoFocus
                value={confirmacao.valor}
                placeholder="nome"
                onChange={(e) =>
                  setConfirmacao({ acao: 'criar', valor: e.target.value, tipo: confirmacao.tipo })
                }
                aria-label="Nome do novo item"
              />
              <button type="submit">OK</button>
              <button type="button" onClick={() => setConfirmacao(null)}>
                ✕
              </button>
            </form>
          )}

          {confirmacao?.acao === 'excluir' && (
            <div className="hud-inspect-confirm">
              {/* Diz PARA ONDE vai. "Excluir?" sem destino faz o usuário supor o pior e
                  desistir de uma ação que é reversível. */}
              <span>Mandar para a lixeira?</span>
              <button
                type="button"
                className="hud-inspect-danger"
                onClick={() => {
                  setConfirmacao(null);
                  void acao(() => trashPath(path), 'na lixeira', true);
                }}
              >
                EXCLUIR
              </button>
              <button type="button" onClick={() => setConfirmacao(null)}>
                ✕
              </button>
            </div>
          )}

          {carregando && <p className="hud-inspect-note">lendo…</p>}
          {erro && <p className="hud-inspect-error">{erro}</p>}
          {aviso && !erro && <p className="hud-inspect-ok">{aviso}</p>}

          {conteudo?.kind === 'file' && !conteudo.readable && (
            <p className="hud-inspect-note">{conteudo.reason}</p>
          )}

          {conteudo?.kind === 'folder' && conteudo.readable && (
            <ul className="hud-inspect-list">
              {conteudo.entries.slice(0, 60).map((entrada) => (
                <li key={entrada.path}>
                  <span data-kind={entrada.kind}>{entrada.kind === 'folder' ? 'DIR' : '·'}</span>
                  {entrada.name}
                </li>
              ))}
              {conteudo.entries.length > 60 && (
                <li className="hud-inspect-note">
                  +{conteudo.entries.length - 60} itens
                </li>
              )}
            </ul>
          )}

          {conteudo?.kind === 'file' && conteudo.readable && (
            <div className="hud-inspect-editor">
              <div className="hud-inspect-editor-head">
                <span>
                  {conteudo.lines} linhas · {conteudo.encoding}
                  {!conteudo.editable && ' · somente leitura'}
                </span>
                {conteudo.editable && (
                  <button
                    type="button"
                    disabled={!alterado || salvando}
                    onClick={() => void salvar()}
                  >
                    {salvando ? 'SALVANDO…' : alterado ? 'SALVAR' : 'SALVO'}
                  </button>
                )}
              </div>
              <textarea
                className="hud-inspect-text"
                spellCheck={false}
                readOnly={!conteudo.editable}
                value={rascunho ?? conteudo.content}
                onChange={(e) => setRascunho(e.target.value)}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
