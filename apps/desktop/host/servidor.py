"""FILECITY — motor de leitura de disco (substitui o backend Rust).

Por que Python e não o Rust do `src-tauri/`: o Smart App Control do Windows 11 desta
máquina bloqueia a execução de binário sem assinatura, e não aceita exceção por
programa. Os scripts de build do Cargo são exatamente isso, então nem o Tauri compila
nem o .exe resultante abriria. O Python está assinado e roda. O `src-tauri/` fica no
projeto para quem for compilar numa máquina sem esse bloqueio.

O contrato com o frontend é o MESMO que o Rust expunha (volumes, lotes de varredura,
abrir no explorador) — só muda o transporte: HTTP/SSE em vez de IPC do Tauri.

Responsabilidade deste lado, igual à do Rust: ler o disco rápido e SEM OPINIÃO. Toda
decisão sobre o que é projeto e como o mundo é montado continua no TypeScript
(platform/classify.ts).
"""
from __future__ import annotations

import json
import os
import queue
import secrets
import string
import subprocess
import threading
from pathlib import Path

import ctypes
from ctypes import wintypes
from flask import Flask, Response, jsonify, request

RAIZ = Path(__file__).resolve().parent.parent
DIST = RAIZ / "dist"

# Mesmos números do Rust: lote grande demais trava a interface ao desserializar, pequeno
# demais desperdiça viagens.
TAMANHO_LOTE = 2000

# Protege contra junção/symlink circular do Windows, que existe de verdade em
# `C:\Users\<user>\Application Data` e derrubaria a varredura em recursão infinita.
PROFUNDIDADE_MAX = 24

# Pastas nunca visitadas. Repete a lista do TypeScript de propósito: filtrar aqui evita
# varrer e serializar centenas de milhares de entradas que seriam descartadas do outro lado.
PULAR = {
    "node_modules", ".git", ".svn", ".hg", "target", "dist", "build",
    "__pycache__", ".venv", "venv", ".cache", ".next", "vendor",
    "$recycle.bin", "system volume information", "windows.old",
    "winsxs", "temp",
}

app = Flask(__name__, static_folder=None)

# Cancelamento por volume. Varredura de C: leva minutos; prender o usuário nela até o fim
# seria pior que não ter a função.
_cancelar = threading.Event()

# ─── Portão da API ──────────────────────────────────────────────────────────────
#
# Segredo sorteado a cada abertura do app e injetado no `index.html` servido. Toda rota
# `/api/*` exige apresentá-lo.
#
# Por que passou a ser necessário AGORA: até aqui a API lia, escrevia e mandava arquivo pra
# lixeira. Com o terminal ela executa código — e o servidor mora numa porta de loopback que
# QUALQUER processo local pode varrer, inclusive uma aba de navegador aberta noutro site.
# O token é o que separa "a janela do FileCity" de "qualquer coisa que achou a porta".
#
# E ele protege retroativamente o que já existia: apagar e sobrescrever arquivo estavam
# abertos para quem descobrisse a porta desde o primeiro dia.
TOKEN = secrets.token_urlsafe(32)

# Hosts aceitos. Bloqueia **DNS rebinding**: um domínio do atacante que resolve para
# 127.0.0.1 faz o navegador tratar as requisições como mesma origem — mas o cabeçalho
# `Host` continua sendo o domínio dele, não um literal de loopback.
_HOSTS_OK = {"127.0.0.1", "localhost", "[::1]", "::1"}


@app.before_request
def _portao():
    """Só a janela do app entra em `/api/*`.

    Fora de `/api/` nada é exigido: a própria página precisa carregar antes de ter o token,
    e o que ela serve é o `dist/` — arquivos que o usuário já tem.
    """
    if not request.path.startswith("/api/"):
        return None

    hospedeiro = (request.host or "").rsplit(":", 1)[0]
    if hospedeiro not in _HOSTS_OK:
        return jsonify({"error": "host não autorizado"}), 403

    # Cabeçalho no caso normal; query string para o `EventSource`, que por especificação
    # não permite cabeçalho nenhum. O token só trafega dentro do loopback.
    apresentado = request.headers.get("X-FileCity-Token") or request.args.get("token", "")
    if not secrets.compare_digest(apresentado, TOKEN):
        return jsonify({"error": "sessão não autorizada"}), 403

    return None


def _listar_volumes() -> list[dict]:
    """Volumes com rótulo, capacidade e espaço livre.

    Usa a API do Windows direto porque `shutil.disk_usage` não dá rótulo nem tipo, e
    varrer A:..Z: com `os.path.exists` acorda drive de disquete/rede inexistente.
    """
    volumes = []
    if os.name != "nt":
        uso = os.statvfs("/")
        return [{
            "id": "/", "label": "raiz", "mount_point": "/", "kind": "fixed",
            "total_bytes": uso.f_blocks * uso.f_frsize,
            "free_bytes": uso.f_bavail * uso.f_frsize,
        }]

    mascara = ctypes.windll.kernel32.GetLogicalDrives()
    for i, letra in enumerate(string.ascii_uppercase):
        if not (mascara >> i) & 1:
            continue

        raiz = f"{letra}:\\"
        tipo_num = ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(raiz))
        # 2=removível, 3=fixo, 4=rede, 5=CD, 6=RAM. CD-ROM fica de fora: quase sempre
        # vazio, e quando não está, ler mídia óptica inteira trava a varredura.
        if tipo_num not in (2, 3, 4):
            continue

        try:
            total = ctypes.c_ulonglong(0)
            livre = ctypes.c_ulonglong(0)
            ok = ctypes.windll.kernel32.GetDiskFreeSpaceExW(
                ctypes.c_wchar_p(raiz), None,
                ctypes.byref(total), ctypes.byref(livre),
            )
            if not ok or total.value == 0:
                continue
        except OSError:
            continue

        buf = ctypes.create_unicode_buffer(261)
        try:
            ctypes.windll.kernel32.GetVolumeInformationW(
                ctypes.c_wchar_p(raiz), buf, 261, None, None, None, None, 0,
            )
        except OSError:
            pass

        rotulo = buf.value.strip() or f"{letra}:"
        volumes.append({
            "id": f"{letra}:",
            "label": rotulo,
            "mount_point": raiz,
            "kind": {2: "removable", 3: "fixed", 4: "network"}[tipo_num],
            "total_bytes": total.value,
            "free_bytes": livre.value,
        })

    return volumes


def _varrer(raiz: Path, volume_id: str, fila: queue.Queue) -> None:
    """Percorre o volume e empurra lotes na fila. Roda em thread própria."""
    lote: list[dict] = []
    total = 0

    def despachar(final: bool) -> None:
        nonlocal lote
        fila.put({
            "volume_id": volume_id,
            "files": lote,
            "total_so_far": total,
            "done": final,
        })
        lote = []

    pilha: list[tuple[Path, int]] = [(raiz, 0)]

    while pilha:
        if _cancelar.is_set():
            break

        pasta, profundidade = pilha.pop()
        if profundidade > PROFUNDIDADE_MAX:
            continue

        try:
            # scandir e não listdir: traz o tipo e o tamanho junto, sem um stat por arquivo.
            entradas = list(os.scandir(pasta))
        except (PermissionError, OSError):
            # Pasta sem permissão é rotina no Windows. Ignorar e seguir — abortar a
            # varredura inteira por uma pasta seria pior.
            continue

        for entrada in entradas:
            if _cancelar.is_set():
                break

            try:
                # follow_symlinks=False: seguir é o que transforma uma junção do Windows
                # apontando para um ancestral em recursão infinita.
                if entrada.is_symlink():
                    continue

                if entrada.is_dir(follow_symlinks=False):
                    if entrada.name.lower() not in PULAR:
                        pilha.append((Path(entrada.path), profundidade + 1))
                    continue

                info = entrada.stat(follow_symlinks=False)
            except (PermissionError, OSError):
                continue

            relativo = os.path.relpath(entrada.path, raiz).replace("\\", "/")
            if not relativo or relativo.startswith(".."):
                continue

            lote.append({
                "path": relativo,
                "size_bytes": info.st_size,
                "modified_ms": int(info.st_mtime * 1000),
            })
            total += 1

            if len(lote) >= TAMANHO_LOTE:
                despachar(False)

    despachar(True)
    fila.put(None)


@app.get("/api/volumes")
def api_volumes():
    return jsonify(_listar_volumes())


@app.get("/api/scan")
def api_scan():
    """Varre um volume, emitindo lotes por Server-Sent Events.

    Streaming e não resposta única porque a varredura de um disco inteiro leva minutos:
    uma rota que só responde no fim deixaria a tela vazia todo esse tempo. Com lotes, a
    cidade cresce enquanto o disco é lido.
    """
    volume_id = request.args.get("volume", "")
    ponto = request.args.get("mount", "")

    if not volume_id or not ponto:
        return jsonify({"error": "volume e mount são obrigatórios"}), 400

    raiz = Path(ponto)
    if not raiz.exists():
        return jsonify({"error": f"volume não encontrado: {ponto}"}), 404

    _cancelar.clear()
    fila: queue.Queue = queue.Queue(maxsize=8)
    threading.Thread(target=_varrer, args=(raiz, volume_id, fila), daemon=True).start()

    def fluxo():
        while True:
            item = fila.get()
            if item is None:
                break
            yield f"data: {json.dumps(item)}\n\n"

    return Response(
        fluxo(),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/cancel")
def api_cancel():
    _cancelar.set()
    return jsonify({"ok": True})


# ─────────────────────────────────────────────────────────────────────────────
# OPERAÇÕES DE ARQUIVO
#
# Tudo aqui atravessa `_resolver()` primeiro. É a fronteira única de autorização
# (Lei XVIII): nenhuma rota abaixo toca o disco com um caminho que veio cru do front.
# ─────────────────────────────────────────────────────────────────────────────

# Teto de leitura para pré-visualização. Arquivo maior é recusado com o motivo, não
# truncado em silêncio: mostrar metade de um JSON e deixar salvar por cima apagaria o resto.
LIMITE_PREVIA = 2 * 1024 * 1024

# Extensões tratadas como texto editável. Lista de permissão e não de bloqueio: o padrão
# para o desconhecido é "não sei ler", que é honesto — o contrário abriria um .exe como
# texto e ofereceria salvar por cima.
EXT_TEXTO = {
    ".txt", ".md", ".markdown", ".json", ".jsonc", ".yaml", ".yml", ".toml", ".ini",
    ".cfg", ".conf", ".env", ".log", ".csv", ".tsv", ".xml", ".svg", ".html", ".htm",
    ".css", ".scss", ".sass", ".less", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx",
    ".py", ".rs", ".go", ".java", ".kt", ".c", ".h", ".cpp", ".hpp", ".cs", ".rb",
    ".php", ".sh", ".bash", ".ps1", ".bat", ".sql", ".gradle", ".properties", ".gitignore",
}

# Teto de itens devolvidos por pasta. 5000 é bem acima do que uma pessoa lê e bem abaixo do que
# trava o navegador; acima disso o front pagina. O que NÃO se faz é cortar sem avisar.
TETO_ENTRADAS = 5000

# Atributos do Windows que mudam a leitura de um item. `st_file_attributes` só existe no
# Windows — em outro sistema o campo simplesmente não vem, e o front trata como ausente.
_ATTR_OCULTO = 0x2
_ATTR_SISTEMA = 0x4
_ATTR_SOMENTE_LEITURA = 0x1
_ATTR_ATALHO = 0x400  # reparse point: junction, symlink, OneDrive sob demanda


def _descrever_entrada(e: os.DirEntry) -> dict:
    """Um item de pasta, com o que o explorador precisa para ORDENAR e AVISAR.

    Antes daqui só saíam nome, tipo, caminho e tamanho. Faltava a data — a coluna que todo
    explorador tem e pela qual quase toda busca real começa ("o que eu mexi ontem?") — e
    faltavam os atributos: sem eles a interface não tem como distinguir um arquivo oculto do
    sistema de um documento seu, e acaba oferecendo LIXEIRA para os dois do mesmo jeito.

    Nunca levanta: um item ilegível vira um item com zeros, porque derrubar a listagem inteira
    por causa de um arquivo travado seria trocar informação parcial por nenhuma.
    """
    try:
        pasta = e.is_dir(follow_symlinks=False)
    except OSError:
        pasta = False

    item = {
        "name": e.name,
        "kind": "folder" if pasta else "file",
        "path": str(Path(e.path)).replace("\\", "/"),
        "size_bytes": 0,
        "modified_ms": 0,
    }

    try:
        info = e.stat(follow_symlinks=False)
    except OSError:
        item["ilegivel"] = True
        return item

    if not pasta:
        item["size_bytes"] = info.st_size
    item["modified_ms"] = int(info.st_mtime * 1000)

    attrs = getattr(info, "st_file_attributes", 0)
    if attrs:
        if attrs & (_ATTR_OCULTO | _ATTR_SISTEMA):
            item["oculto"] = True
        if attrs & _ATTR_SOMENTE_LEITURA:
            item["somente_leitura"] = True
        if attrs & _ATTR_ATALHO:
            item["atalho"] = True

    return item


def _resolver(caminho: str) -> Path:
    """Normaliza e valida um caminho vindo do front.

    Levanta ValueError com motivo em português. Bloqueia travessia de diretório
    (`..`), caminho relativo e caminho que não esteja dentro de um volume real — o
    workspace autorizado é o conjunto de volumes listados (Lei XX).
    """
    if not caminho or not caminho.strip():
        raise ValueError("caminho vazio")

    cru = caminho.strip().replace("/", os.sep)

    # Rejeita ANTES de resolver, e não depois.
    #
    # `Path.resolve()` completa caminho relativo com o diretório de trabalho do servidor —
    # então `../../../windows` virava um caminho válido dentro do volume do próprio app e
    # passava na checagem seguinte. O indexador só produz caminho absoluto (ver
    # classify.ts::absolutePath), então relativo chegando aqui é defeito ou ataque; nos dois
    # casos a resposta certa é recusar, nunca adivinhar a raiz.
    bruto = Path(cru)
    if not bruto.is_absolute():
        raise ValueError("caminho precisa ser absoluto")

    # `..` também é recusado explicitamente. `resolve()` colapsaria sem erro, mas aí a rota
    # agiria sobre um alvo diferente do que o usuário viu na tela — silencioso é o pior tipo
    # de errado numa operação que apaga arquivo.
    if ".." in bruto.parts:
        raise ValueError("caminho não pode conter '..'")

    alvo = bruto.resolve()

    if os.name == "nt":
        raizes = {Path(v["mount_point"]).resolve() for v in _listar_volumes()}
        if not any(alvo == raiz or raiz in alvo.parents for raiz in raizes):
            raise ValueError("caminho fora dos volumes autorizados")

    return alvo


def _erro(mensagem: str, codigo: int = 400):
    return jsonify({"error": mensagem}), codigo


@app.post("/api/reveal")
def api_reveal():
    """Abre o arquivo no explorador. Fecha o ciclo: ver na cidade, chegar no disco."""
    try:
        alvo = _resolver((request.get_json(silent=True) or {}).get("path", ""))
    except ValueError as e:
        return _erro(str(e))

    if not alvo.exists():
        return _erro("caminho não existe", 404)
    if os.name != "nt":
        return _erro("disponível apenas no Windows", 501)

    # Lista de argumentos, nunca string com shell: caminho com espaço ou aspas viraria
    # injeção de comando.
    subprocess.Popen(["explorer", "/select,", str(alvo)])
    return jsonify({"ok": True})


@app.post("/api/open")
def api_open():
    """Abre no programa padrão do sistema."""
    try:
        alvo = _resolver((request.get_json(silent=True) or {}).get("path", ""))
    except ValueError as e:
        return _erro(str(e))

    if not alvo.exists():
        return _erro("caminho não existe", 404)
    if os.name != "nt":
        return _erro("disponível apenas no Windows", 501)

    os.startfile(str(alvo))  # noqa: S606 — caminho já validado por _resolver
    return jsonify({"ok": True})


@app.get("/api/file")
def api_ler_arquivo():
    """Conteúdo do arquivo para pré-visualização/edição.

    Sempre responde 200 com um diagnóstico quando não dá para ler (grande demais, binário,
    sem permissão). O front precisa distinguir "não deu para ler e por quê" de "falhou" —
    um 4xx aqui viraria mensagem de erro genérica para um caso perfeitamente normal.
    """
    try:
        alvo = _resolver(request.args.get("path", ""))
    except ValueError as e:
        return _erro(str(e))

    if not alvo.exists():
        return _erro("arquivo não existe", 404)

    if alvo.is_dir():
        try:
            crus = [_descrever_entrada(e) for e in os.scandir(alvo)]
        except (PermissionError, OSError) as e:
            return jsonify({"kind": "folder", "readable": False, "reason": str(e)})

        crus.sort(key=lambda i: (i["kind"] != "folder", i["name"].lower()))
        total = len(crus)
        itens = crus[:TETO_ENTRADAS]
        # O corte precisa ser DECLARADO. Antes eram 500 itens fatiados em silêncio: uma pasta
        # com 3 mil arquivos mostrava 500 e afirmava, pela ausência de qualquer aviso, que era
        # tudo. Omitir é mentir (Lei I) — agora o front recebe o total e mostra o que faltou.
        return jsonify({
            "kind": "folder",
            "readable": True,
            "entries": itens,
            "total": total,
            "truncated": total > len(itens),
        })

    try:
        info = alvo.stat()
    except OSError as e:
        return jsonify({"kind": "file", "readable": False, "reason": str(e)})

    base = {
        "kind": "file",
        "path": str(alvo).replace("\\", "/"),
        "name": alvo.name,
        "size_bytes": info.st_size,
        "modified_ms": int(info.st_mtime * 1000),
        "extension": alvo.suffix.lower(),
        "editable": False,
    }

    if info.st_size > LIMITE_PREVIA:
        mb = LIMITE_PREVIA / 1024 / 1024
        return jsonify({**base, "readable": False,
                        "reason": f"arquivo maior que {mb:.0f} MB — abra no programa padrão"})

    if alvo.suffix.lower() not in EXT_TEXTO:
        return jsonify({**base, "readable": False,
                        "reason": "formato não é texto — abra no programa padrão"})

    try:
        bruto = alvo.read_bytes()
    except (PermissionError, OSError) as e:
        return jsonify({**base, "readable": False, "reason": str(e)})

    # Byte zero é o teste prático de binário: nenhum texto real o contém, e ele aparece cedo
    # em qualquer formato binário que tenha se disfarçado com uma extensão de texto.
    if b"\x00" in bruto[:8192]:
        return jsonify({**base, "readable": False, "reason": "conteúdo binário"})

    try:
        texto = bruto.decode("utf-8")
        codificacao = "utf-8"
    except UnicodeDecodeError:
        # Latin-1 nunca falha, mas pode inventar caracteres. Editar e salvar por cima
        # corromperia o arquivo, então o texto vem para LER e o salvar fica bloqueado.
        texto = bruto.decode("latin-1")
        codificacao = "latin-1"

    return jsonify({
        **base,
        "readable": True,
        "editable": codificacao == "utf-8",
        "encoding": codificacao,
        "content": texto,
        "lines": texto.count("\n") + 1,
    })


@app.post("/api/file")
def api_salvar_arquivo():
    """Salva o conteúdo editado.

    Escreve em arquivo temporário e troca por `os.replace` (atômico no mesmo volume). Uma
    escrita direta que falhe no meio deixa o arquivo do usuário truncado — perder o
    original por causa de uma queda no meio do salvamento é inaceitável (Lei XIX).
    """
    corpo = request.get_json(silent=True) or {}
    try:
        alvo = _resolver(corpo.get("path", ""))
    except ValueError as e:
        return _erro(str(e))

    conteudo = corpo.get("content")
    if conteudo is None:
        return _erro("content é obrigatório")
    if not alvo.exists() or alvo.is_dir():
        return _erro("só é possível salvar em arquivo existente", 404)
    if alvo.suffix.lower() not in EXT_TEXTO:
        return _erro("formato não editável como texto")

    temporario = alvo.with_suffix(alvo.suffix + ".filecity-tmp")
    try:
        temporario.write_text(conteudo, encoding="utf-8", newline="")
        os.replace(temporario, alvo)
    except (PermissionError, OSError) as e:
        temporario.unlink(missing_ok=True)
        return _erro(f"não foi possível salvar: {e}", 403)

    info = alvo.stat()
    return jsonify({"ok": True, "size_bytes": info.st_size,
                    "modified_ms": int(info.st_mtime * 1000)})


@app.post("/api/rename")
def api_renomear():
    corpo = request.get_json(silent=True) or {}
    try:
        alvo = _resolver(corpo.get("path", ""))
    except ValueError as e:
        return _erro(str(e))

    novo = (corpo.get("name") or "").strip()
    if not novo:
        return _erro("nome é obrigatório")
    # Separador no nome transformaria "renomear" em "mover para outro lugar" sem o usuário
    # pedir — inclusive para fora do volume.
    if any(c in novo for c in '\\/:*?"<>|'):
        return _erro('nome não pode conter \\ / : * ? " < > |')
    if not alvo.exists():
        return _erro("caminho não existe", 404)

    destino = alvo.with_name(novo)
    if destino.exists():
        return _erro("já existe algo com esse nome", 409)

    try:
        alvo.rename(destino)
    except (PermissionError, OSError) as e:
        return _erro(f"não foi possível renomear: {e}", 403)

    return jsonify({"ok": True, "path": str(destino).replace("\\", "/"), "name": novo})


@app.post("/api/delete")
def api_excluir():
    """Manda para a LIXEIRA, nunca apaga direto (Lei XIX: operação destrutiva precisa de
    caminho de volta).

    Usa `SHFileOperationW` com FOF_ALLOWUNDO. `os.remove` apagaria de vez, e um clique
    errado no app custaria o arquivo do usuário.
    """
    try:
        alvo = _resolver((request.get_json(silent=True) or {}).get("path", ""))
    except ValueError as e:
        return _erro(str(e))

    if not alvo.exists():
        return _erro("caminho não existe", 404)
    if os.name != "nt":
        return _erro("disponível apenas no Windows", 501)

    class _SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [
            ("hwnd", ctypes.c_void_p),
            ("wFunc", ctypes.c_uint),
            ("pFrom", ctypes.c_wchar_p),
            ("pTo", ctypes.c_wchar_p),
            ("fFlags", ctypes.c_uint16),
            ("fAnyOperationsAborted", ctypes.c_int),
            ("hNameMappings", ctypes.c_void_p),
            ("lpszProgressTitle", ctypes.c_wchar_p),
        ]

    FO_DELETE = 3
    FOF_ALLOWUNDO = 0x40      # é este que manda para a lixeira em vez de apagar
    FOF_NOCONFIRMATION = 0x10  # a confirmação é do app, não do Windows
    FOF_SILENT = 0x4

    op = _SHFILEOPSTRUCTW(
        hwnd=None, wFunc=FO_DELETE,
        # Duplo \0 no fim: a API espera lista de caminhos terminada em nulo duplo.
        pFrom=str(alvo) + "\0\0", pTo=None,
        fFlags=FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT,
        fAnyOperationsAborted=0, hNameMappings=None, lpszProgressTitle=None,
    )

    resultado = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
    if resultado != 0 or op.fAnyOperationsAborted:
        return _erro(f"não foi possível excluir (código {resultado})", 403)

    return jsonify({"ok": True, "trashed": True})


@app.post("/api/create")
def api_criar():
    """Cria arquivo vazio ou pasta dentro de um diretório existente.

    Nunca sobrescreve: se já existe algo com o nome, recusa com 409. Um "criar" que apaga o
    que estava lá é a pior classe de operação destrutiva — a que não avisa que foi destrutiva.
    """
    corpo = request.get_json(silent=True) or {}
    try:
        pai = _resolver(corpo.get("parent", ""))
    except ValueError as e:
        return _erro(str(e))

    nome = (corpo.get("name") or "").strip()
    tipo = corpo.get("kind", "file")

    if not nome:
        return _erro("nome é obrigatório")
    if any(c in nome for c in '\\/:*?"<>|'):
        return _erro('nome não pode conter \\ / : * ? " < > |')
    if tipo not in ("file", "folder"):
        return _erro("kind precisa ser 'file' ou 'folder'")

    # O pai pode ser um arquivo: nesse caso cria ao lado dele, que é o que o usuário quer ao
    # ter um arquivo selecionado na cidade.
    if pai.is_file():
        pai = pai.parent
    if not pai.is_dir():
        return _erro("pasta de destino não existe", 404)

    alvo = pai / nome
    if alvo.exists():
        return _erro("já existe algo com esse nome", 409)

    try:
        if tipo == "folder":
            alvo.mkdir()
        else:
            # x = falha se existir. Fecha a corrida entre o teste acima e a criação.
            with open(alvo, "x", encoding="utf-8"):
                pass
    except (PermissionError, OSError) as e:
        return _erro(f"não foi possível criar: {e}", 403)

    return jsonify({"ok": True, "path": str(alvo).replace("\\", "/"), "name": nome})


@app.post("/api/move")
def api_mover():
    """Move um item para dentro de outra pasta.

    Separado de `/api/rename` de propósito, mesmo que os dois acabem num `os.replace`: mover
    e renomear falham por motivos diferentes e merecem mensagens diferentes. Renomear colide
    com um irmão; mover colide com o destino, ou atravessa volumes — e aí não é mais uma
    operação atômica do sistema de arquivos, é uma cópia seguida de exclusão.
    """
    corpo = request.get_json(silent=True) or {}
    try:
        origem = _resolver(corpo.get("path", ""))
        destino_pasta = _resolver(corpo.get("into", ""))
    except ValueError as e:
        return _erro(str(e))

    if not origem.exists():
        return _erro("o item de origem não existe", 404)
    if not destino_pasta.is_dir():
        return _erro("o destino não é uma pasta", 400)

    # Mover uma pasta para dentro dela mesma apaga a árvore no meio do caminho. O sistema
    # até recusa, mas com um erro que não explica nada — melhor barrar aqui, com o motivo.
    if origem == destino_pasta or origem in destino_pasta.parents:
        return _erro("não dá para mover uma pasta para dentro dela mesma")
    if origem.parent == destino_pasta:
        return jsonify({"ok": True, "path": str(origem).replace("\\", "/"), "noop": True})

    alvo = destino_pasta / origem.name
    if alvo.exists():
        return _erro(f'já existe "{origem.name}" no destino', 409)

    try:
        # `shutil.move` e não `os.replace`: entre volumes diferentes o `replace` levanta
        # `OSError` e o usuário não teria como mover de C: para D: — que é metade dos casos.
        import shutil
        shutil.move(str(origem), str(alvo))
    except (PermissionError, OSError) as e:
        return _erro(f"não foi possível mover: {e}", 403)

    return jsonify({"ok": True, "path": str(alvo).replace("\\", "/")})


# ─── Tamanho de pasta ───────────────────────────────────────────────────────────
#
# Guardado entre chamadas: rolar a lista pede o mesmo tamanho várias vezes, e recalcular
# uma pasta grande a cada rolagem torraria o disco à toa.
_TAMANHOS: dict[str, dict] = {}
_TAMANHOS_LOCK = threading.Lock()

# Orçamento por pasta. Uma pasta gigante devolve o que deu tempo de somar, marcada como
# PARCIAL — meio número declarado vale mais que um giro de ampulheta sem fim (Lei I: não
# afirmar mais do que se sabe).
ORCAMENTO_TAMANHO_S = 1.5


def _somar_arvore(raiz: Path, ate: float) -> tuple[int, int, bool]:
    """Bytes e arquivos da subárvore, com prazo. Devolve (bytes, arquivos, completo)."""
    import time as _t
    bytes_totais = 0
    arquivos = 0
    pilha = [raiz]
    completo = True

    while pilha:
        if _t.monotonic() > ate:
            completo = False
            break
        atual = pilha.pop()
        try:
            with os.scandir(atual) as entradas:
                for e in entradas:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            # `follow_symlinks=False` em toda parte: junção circular do Windows
                            # (existe de verdade em `Application Data`) viraria laço infinito.
                            pilha.append(Path(e.path))
                        elif e.is_file(follow_symlinks=False):
                            bytes_totais += e.stat(follow_symlinks=False).st_size
                            arquivos += 1
                    except OSError:
                        continue
        except (PermissionError, OSError):
            # Pasta sem permissão é o caso normal no Windows. Some da soma, mas não derruba
            # o total inteiro — e o resultado deixa de ser completo.
            completo = False

    return bytes_totais, arquivos, completo


@app.get("/api/size")
def api_tamanho():
    """Tamanho recursivo de uma pasta.

    Existe porque a coluna TAMANHO mostrava `—` para toda pasta, e "o que está comendo meu
    disco" é a pergunta número um de um gerenciador de arquivos.
    """
    import time as _t
    try:
        alvo = _resolver(request.args.get("path", ""))
    except ValueError as e:
        return _erro(str(e))

    if not alvo.is_dir():
        return _erro("o caminho não é uma pasta", 400)

    chave = str(alvo)
    with _TAMANHOS_LOCK:
        guardado = _TAMANHOS.get(chave)
    # Resultado incompleto não vira cache eterno: na próxima vez tenta de novo, porque a
    # pasta pode ter encolhido ou o disco pode estar menos ocupado.
    if guardado and guardado["completo"]:
        return jsonify({**guardado, "cache": True})

    b, n, completo = _somar_arvore(alvo, _t.monotonic() + ORCAMENTO_TAMANHO_S)
    resultado = {"path": chave.replace("\\", "/"), "bytes": b, "files": n, "completo": completo}
    with _TAMANHOS_LOCK:
        _TAMANHOS[chave] = resultado
    return jsonify({**resultado, "cache": False})


# ─── Cache do índice ────────────────────────────────────────────────────────────
#
# Guarda o MUNDO JÁ CLASSIFICADO, não a lista de arquivos. A lista crua de C: tem 826 mil
# entradas (~66 MB em JSON) e serializá-la custaria mais que a varredura; o mundo classificado
# tem ~32 mil e cabe em poucos megabytes.
#
# ⚠️ O que isto resolve NÃO é a varredura. Ela continua levando 66s, porque percorrer o
# diretório é o custo, e sem o journal de mudanças do NTFS não há como pular isso. O que
# resolve é a ESPERA: a cidade aparece na hora, com o que foi visto da última vez, e a
# varredura corrige por trás.
def _pasta_cache() -> Path:
    base = os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_CACHE_HOME") or str(Path.home())
    pasta = Path(base) / "FileCity"
    pasta.mkdir(parents=True, exist_ok=True)
    return pasta


@app.get("/api/cache")
def api_cache_ler():
    arquivo = _pasta_cache() / "mundo.json"
    if not arquivo.exists():
        return jsonify({"presente": False})
    try:
        dados = json.loads(arquivo.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        # Cache corrompido não é erro do usuário nem motivo para travar a abertura: some.
        arquivo.unlink(missing_ok=True)
        return jsonify({"presente": False})
    return jsonify({"presente": True, **dados})


@app.post("/api/cache")
def api_cache_gravar():
    corpo = request.get_json(silent=True) or {}
    if not isinstance(corpo.get("projects"), list):
        return _erro("nada para guardar")

    arquivo = _pasta_cache() / "mundo.json"
    temporario = arquivo.with_suffix(".json.tmp")
    try:
        # Escrita atômica, como no salvar de arquivo: um cache truncado por queda de energia
        # seria pior que cache nenhum, porque a próxima abertura falharia em vez de varrer.
        temporario.write_text(json.dumps(corpo, ensure_ascii=False), encoding="utf-8")
        os.replace(temporario, arquivo)
    except OSError as e:
        temporario.unlink(missing_ok=True)
        return _erro(f"não foi possível guardar o cache: {e}", 500)
    return jsonify({"ok": True, "bytes": arquivo.stat().st_size})


@app.post("/api/cache/clear")
def api_cache_limpar():
    (_pasta_cache() / "mundo.json").unlink(missing_ok=True)
    with _TAMANHOS_LOCK:
        _TAMANHOS.clear()
    return jsonify({"ok": True})


# ─── Vigia do sistema de arquivos ───────────────────────────────────────────────
#
# Sem isto a cidade é uma FOTOGRAFIA: arquivo salvo depois da varredura não existe até
# reindexar tudo. `ReadDirectoryChangesW` é a API do Windows que avisa — a mesma que o
# explorador do sistema usa para atualizar a janela sozinho.
_FILE_LIST_DIRECTORY = 0x0001
_FILE_SHARE_TUDO = 0x1 | 0x2 | 0x4
_OPEN_EXISTING = 3
_FILE_FLAG_BACKUP_SEMANTICS = 0x02000000  # obrigatório para abrir um DIRETÓRIO
_FILTRO_MUDANCA = (
    0x1    # nome de arquivo
    | 0x2  # nome de pasta
    | 0x8  # tamanho
    | 0x10  # última escrita
)
_HANDLE_INVALIDO = ctypes.c_void_p(-1).value
_ACOES = {1: "criado", 2: "removido", 3: "alterado", 4: "renomeado", 5: "renomeado"}

# Janela de agrupamento. Um `npm install` gera milhares de eventos em segundos; mandar um a
# um entupiria o canal e faria o front reconstruir o mundo sem parar.
_DEBOUNCE_S = 0.6


def _vigiar(raiz: Path, fila: queue.Queue, parar: threading.Event) -> None:
    """Fica lendo mudanças de uma árvore e empurra lotes agrupados para a fila."""
    import time as _t

    k = ctypes.windll.kernel32
    # `restype`/`argtypes` declarados de propósito: sem eles, o ctypes assume que a função
    # devolve um `int` de 32 bits, e um HANDLE de 64 bits chega TRUNCADO. A falha é
    # intermitente por natureza — só aparece quando o sistema entrega um handle alto — e o
    # sintoma seria "o vigia parou de funcionar hoje", sem erro nenhum.
    k.CreateFileW.restype = wintypes.HANDLE
    k.CreateFileW.argtypes = [
        wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p,
        wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE,
    ]
    k.ReadDirectoryChangesW.restype = wintypes.BOOL
    k.ReadDirectoryChangesW.argtypes = [
        wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, wintypes.BOOL, wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p, ctypes.c_void_p,
    ]

    handle = k.CreateFileW(
        str(raiz), _FILE_LIST_DIRECTORY, _FILE_SHARE_TUDO, None,
        _OPEN_EXISTING, _FILE_FLAG_BACKUP_SEMANTICS, None,
    )
    if not handle or handle == _HANDLE_INVALIDO:
        fila.put({"volume": str(raiz), "erro": "não foi possível vigiar este volume"})
        return

    # 64 KB é o teto prático para árvore remota e um valor confortável para local. Estourar
    # não perde a informação de que ALGO mudou — só perde quais arquivos (ver ERRO_ENUM).
    tamanho = 64 * 1024
    buffer = ctypes.create_string_buffer(tamanho)
    lidos = wintypes.DWORD(0)

    pendentes: dict[str, str] = {}
    ultimo_envio = _t.monotonic()

    try:
        while not parar.is_set():
            ok = k.ReadDirectoryChangesW(
                handle, buffer, tamanho, True, _FILTRO_MUDANCA,
                ctypes.byref(lidos), None, None,
            )
            if not ok:
                break

            if lidos.value == 0:
                # Buffer estourou: o Windows avisa que houve mudanças e descarta quais.
                # Dizer "muita coisa mudou" é honesto; fingir que nada mudou não seria.
                pendentes["*"] = "muitas"
            else:
                deslocamento = 0
                while True:
                    cabecalho = ctypes.cast(
                        ctypes.byref(buffer, deslocamento),
                        ctypes.POINTER(ctypes.c_ulong * 3),
                    ).contents
                    proximo, acao, tamanho_nome = cabecalho[0], cabecalho[1], cabecalho[2]
                    nome = ctypes.wstring_at(
                        ctypes.byref(buffer, deslocamento + 12), tamanho_nome // 2,
                    )
                    if nome:
                        relativo = nome.replace("\\", "/")
                        if not _ignorar_no_vigia(relativo):
                            pendentes[relativo] = _ACOES.get(acao, "alterado")
                    if proximo == 0:
                        break
                    deslocamento += proximo

            agora = _t.monotonic()
            if pendentes and agora - ultimo_envio >= _DEBOUNCE_S:
                fila.put({"volume": str(raiz).replace("\\", "/"),
                          "changes": [{"path": p, "kind": a} for p, a in pendentes.items()][:200],
                          "total": len(pendentes)})
                pendentes.clear()
                ultimo_envio = agora
    finally:
        k.CloseHandle(handle)


# Lista PRÓPRIA do vigia, mais estreita que a da varredura.
#
# A primeira versão reusava `PULAR`, e a bancada pegou o erro: `PULAR` contém `temp`, então
# criar um arquivo numa pasta dentro de `Temp` não gerava evento nenhum — enquanto o usuário
# estava com aquela pasta aberta na tela.
#
# São duas perguntas diferentes. A varredura pergunta "vale virar cidade?", e temporário não
# vale. O vigia pergunta "alguém pode estar olhando isto agora?", e a resposta é sim para
# qualquer pasta. Aqui só ficam de fora os lugares que geram ENXURRADA — um `git status` ou um
# build escrevem centenas de arquivos por segundo, e nada disso é uma mudança que interessa.
PULAR_NO_VIGIA = {
    "node_modules", ".git", "__pycache__", ".cache", "target", "dist", "build",
    "$recycle.bin", "system volume information", ".next", "winsxs",
}


def _ignorar_no_vigia(relativo: str) -> bool:
    partes = relativo.lower().split("/")
    return any(p in PULAR_NO_VIGIA for p in partes[:-1])


@app.get("/api/watch")
def api_watch():
    """Fluxo de mudanças do disco (SSE).

    Um vigia por volume pedido. O cliente reabre se cair; não há estado a preservar do lado
    de cá — o que interessa é o próximo evento, não o histórico.
    """
    if os.name != "nt":
        return _erro("disponível apenas no Windows", 501)

    montagens = [m for m in (request.args.get("mounts", "").split(",")) if m.strip()]
    if not montagens:
        return _erro("informe ao menos um volume em `mounts`")

    fila: queue.Queue = queue.Queue(maxsize=64)
    parar = threading.Event()

    for m in montagens[:8]:
        raiz = Path(m)
        if raiz.exists():
            threading.Thread(target=_vigiar, args=(raiz, fila, parar), daemon=True).start()

    def fluxo():
        try:
            while True:
                try:
                    item = fila.get(timeout=20)
                except queue.Empty:
                    # Comentário SSE como batimento: sem tráfego, proxies e o próprio
                    # navegador encerram a conexão por ociosidade.
                    yield ": ping\n\n"
                    continue
                yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"
        finally:
            parar.set()

    return Response(fluxo(), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.get("/api/shells")
def api_shells():
    """Quais interpretadores esta máquina tem.

    O front precisa saber para poder PREFERIR o PowerShell 7: ele escreve UTF-8 por padrão,
    enquanto o 5.1 escreve cp850 num cano e perde travessão, aspas curvas e qualquer
    caractere fora do latim-1 antes de chegar aqui.
    """
    import shutil as _sh
    disponiveis = []
    for identificador, executavel, rotulo in (
        ("pwsh", "pwsh", "PowerShell 7"),
        ("powershell", "powershell", "PowerShell 5"),
        ("cmd", "cmd", "cmd"),
    ):
        if _sh.which(executavel):
            disponiveis.append({"id": identificador, "label": rotulo})
    return jsonify({"shells": disponiveis, "oem": _OEM})


@app.get("/api/resources")
def api_recursos():
    """CPU, memória e disco reais.

    O painel mostrava números fixos. Um medidor que não mede é pior que um ausente: ele
    afirma. Sem psutil (não instalado) — CPU vem do tempo ocioso do sistema entre duas
    amostras, memória e disco da API do Windows.
    """
    if os.name != "nt":
        return jsonify({"cpu": None, "ram": None, "disco": None})

    class _MEMORYSTATUSEX(ctypes.Structure):
        _fields_ = [
            ("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
            ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
        ]

    mem = _MEMORYSTATUSEX()
    mem.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
    ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(mem))

    volumes = _listar_volumes()
    total = sum(v["total_bytes"] for v in volumes) or 1
    livre = sum(v["free_bytes"] for v in volumes)

    return jsonify({
        "cpu": _cpu_percentual(),
        "ram": int(mem.dwMemoryLoad),
        "disco": round((total - livre) / total * 100),
        "ram_total_bytes": int(mem.ullTotalPhys),
        "disco_total_bytes": total,
    })


class _FILETIME(ctypes.Structure):
    _fields_ = [("low", ctypes.c_ulong), ("high", ctypes.c_ulong)]


def _tempos_cpu() -> tuple[int, int]:
    ocioso, kernel, usuario = _FILETIME(), _FILETIME(), _FILETIME()
    ctypes.windll.kernel32.GetSystemTimes(
        ctypes.byref(ocioso), ctypes.byref(kernel), ctypes.byref(usuario),
    )
    juntar = lambda f: (f.high << 32) | f.low  # noqa: E731
    # `kernel` JÁ INCLUI o tempo ocioso — somar os três contaria o ócio duas vezes e o
    # medidor mostraria uso baixo demais em máquina parada.
    return juntar(ocioso), juntar(kernel) + juntar(usuario)


_ultima_amostra_cpu: tuple[int, int] | None = None


def _cpu_percentual() -> int:
    """Uso de CPU entre esta chamada e a anterior.

    Diferença entre amostras e não valor instantâneo: o contador do Windows é cumulativo
    desde o boot, então lê-lo uma vez só devolveria a média da vida da máquina.
    """
    global _ultima_amostra_cpu
    ocioso, total = _tempos_cpu()

    if _ultima_amostra_cpu is None:
        _ultima_amostra_cpu = (ocioso, total)
        return 0

    d_ocioso = ocioso - _ultima_amostra_cpu[0]
    d_total = total - _ultima_amostra_cpu[1]
    _ultima_amostra_cpu = (ocioso, total)

    if d_total <= 0:
        return 0
    return max(0, min(100, round((1 - d_ocioso / d_total) * 100)))


# ─── Terminal ───────────────────────────────────────────────────────────────────
#
# Processos vivos, por id. Precisam ser alcançáveis de outra requisição para o botão de
# interromper existir — sem isso, um `npm install` disparado por engano só terminaria
# fechando o app.
_PROCESSOS: dict[str, subprocess.Popen] = {}

# Teto de linhas ENVIADAS. Um `dir /s` na raiz de C: despeja centenas de milhares de linhas
# e mata o navegador. O que passa do teto é CONTADO e informado no fim — cortar em silêncio
# faria o terminal mentir sobre a saída do comando (Lei I).
TETO_LINHAS = 5000

# Sem console piscando na tela a cada comando.
_SEM_JANELA = 0x08000000 if os.name == "nt" else 0


# Página de código OEM da máquina (850 em Windows pt-BR, 437 em en-US). É nela que o console
# do Windows escreve quando ninguém pede outra coisa.
def _pagina_oem() -> str:
    if os.name != "nt":
        return "utf-8"
    try:
        return f"cp{ctypes.windll.kernel32.GetOEMCP()}"
    except OSError:
        return "cp850"


_OEM = _pagina_oem()


def _decodificar(bruto: bytes) -> str:
    """Texto de uma linha de saída, sem apostar numa codificação só.

    Tenta UTF-8 ESTRITO primeiro e cai na página OEM da máquina. A ordem não é arbitrária:
    UTF-8 é o único que dá para VERIFICAR — sequência inválida levanta exceção. A cp850
    decodifica qualquer byte sem reclamar, então testá-la antes aceitaria texto UTF-8 e o
    transformaria em mojibake silencioso, que é o pior resultado possível.

    ⚠️ **Limite real:** o PowerShell 5.1 e o `cmd` escrevem em cp850 quando a saída vai para
    um cano (medido — ver `_montar_comando`). Isso cobre o português inteiro com fidelidade,
    mas caractere fora da cp850 (CJK, emoji) chega já perdido do outro lado, e nenhuma
    decodificação recupera. Resolve-se instalando o PowerShell 7, que escreve UTF-8 por
    padrão; esta máquina só tem o 5.1.
    """
    try:
        return bruto.decode("utf-8")
    except UnicodeDecodeError:
        try:
            return bruto.decode(_OEM)
        except (UnicodeDecodeError, LookupError):
            return bruto.decode("utf-8", "replace")


def _montar_comando(shell: str, comando: str) -> list[str]:
    """Argumentos do interpretador — o comando do usuário, e nada mais.

    Havia prefixo de codificação nos dois, e **medir derrubou os dois**:

    - `cmd`: `chcp 65001` não muda nada quando a saída vai para um cano. Medido — com e sem
      ele, os bytes que voltam são os mesmos da cp850. Era encanamento decorativo.
    - `powershell`: `[Console]::OutputEncoding=[Text.Encoding]::UTF8` **funciona** e produz
      UTF-8 de verdade. Mas o PowerShell imprime o texto da invocação dentro de cada
      `Write-Error` — então **a minha linha de encanamento aparecia dentro da mensagem de
      erro do usuário**. Separar por nova linha piorou: o erro passou a mostrar só o prefixo
      e a esconder o comando de quem escreveu.

    Entre "acento certo com o terminal sujo" e "acento certo com o terminal limpo", a segunda
    ganha: `_decodificar` resolve a cp850 sem ajuda do interpretador.
    """
    if shell == "cmd":
        # `/d` pula o AutoRun do registro, que pode injetar comando em toda sessão de cmd.
        return ["cmd", "/d", "/c", comando]
    # `pwsh` (PowerShell 7) escreve UTF-8 por padrão e não sofre o limite da cp850. Quando
    # existe na máquina, é ele — o 5.1 fica como o que sempre está lá.
    executavel = "pwsh" if shell == "pwsh" else "powershell"
    return [
        executavel, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-Command", comando,
    ]


@app.post("/api/exec")
def api_exec():
    """Roda um comando na pasta indicada e devolve a saída em fluxo (NDJSON).

    ⚠️ **Não é um terminal interativo.** Não há PTY: `stdin` é fechado de propósito, então
    um programa que peça entrada recebe EOF e termina, em vez de pendurar o painel para
    sempre. REPL (`python`, `node` sem argumento) e editor de tela cheia (`vim`) não
    funcionam aqui — e é melhor que falhem rápido e visivelmente do que travem.

    NDJSON e não SSE porque `EventSource` só faz GET, e este precisa ser POST: é o método
    que dispara verificação prévia entre origens no navegador, fechando a porta para uma
    página qualquer disparar comando na porta de loopback.
    """
    corpo = request.get_json(silent=True) or {}
    comando = (corpo.get("command") or "").strip()
    shell = corpo.get("shell") or "powershell"

    if not comando:
        return _erro("comando vazio")
    if shell not in ("pwsh", "powershell", "cmd"):
        return _erro("shell precisa ser 'pwsh', 'powershell' ou 'cmd'")
    if os.name != "nt":
        return _erro("disponível apenas no Windows", 501)

    try:
        alvo = _resolver(corpo.get("cwd", ""))
    except ValueError as e:
        return _erro(str(e))

    # Comando disparado com um ARQUIVO selecionado roda na pasta dele — é o que a pessoa
    # quer dizer com "aqui", e o sistema recusaria um arquivo como diretório de trabalho.
    pasta = alvo if alvo.is_dir() else alvo.parent
    if not pasta.is_dir():
        return _erro("a pasta de trabalho não existe", 404)

    try:
        processo = subprocess.Popen(  # noqa: S603 — execução é a função desta rota
            _montar_comando(shell, comando),
            cwd=str(pasta),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            creationflags=_SEM_JANELA,
        )
    except OSError as e:
        return _erro(f"não foi possível iniciar: {e}", 500)

    identificador = secrets.token_hex(8)
    _PROCESSOS[identificador] = processo

    def fluxo():
        enviadas = 0
        omitidas = 0
        try:
            yield json.dumps({"id": identificador, "cwd": str(pasta).replace("\\", "/")}) + "\n"
            for bruto in processo.stdout:  # type: ignore[union-attr]
                linha = _decodificar(bruto).rstrip("\r\n")
                if enviadas < TETO_LINHAS:
                    enviadas += 1
                    yield json.dumps({"out": linha}) + "\n"
                else:
                    omitidas += 1
            processo.wait()
            yield json.dumps({
                "done": True, "code": processo.returncode, "omitidas": omitidas,
            }) + "\n"
        finally:
            _PROCESSOS.pop(identificador, None)

    return Response(fluxo(), mimetype="application/x-ndjson")


@app.post("/api/exec/kill")
def api_exec_kill():
    """Interrompe um comando em andamento.

    `taskkill /T` e não `Popen.terminate()`: matar o interpretador deixaria os NETOS vivos —
    um `npm install` continuaria baixando com o painel já limpo, que é a pior das duas
    situações possíveis (parece parado e não está).
    """
    identificador = (request.get_json(silent=True) or {}).get("id", "")
    processo = _PROCESSOS.get(identificador)
    if not processo:
        return _erro("nenhum comando com esse id em execução", 404)

    if os.name == "nt":
        subprocess.run(  # noqa: S603 — pid vem do nosso próprio dicionário
            ["taskkill", "/F", "/T", "/PID", str(processo.pid)],
            capture_output=True, check=False,
        )
    else:
        processo.terminate()

    return jsonify({"ok": True})


@app.get("/")
def index():
    """Serve o app já marcado como nativo.

    A marca é injetada aqui e não gravada no `dist/`: o mesmo build serve o navegador
    (onde a leitura de disco cai no seletor de pasta) e a janela do app (onde lê os
    volumes direto). Gravar a marca no arquivo obrigaria dois builds.
    """
    html = (DIST / "index.html").read_text(encoding="utf-8")
    marca = (
        "<script>"
        "window.__FILECITY_NATIVE__ = true;"
        f'window.__FILECITY_TOKEN__ = "{TOKEN}";'
        "</script>"
    )
    resposta = Response(html.replace("</head>", f"{marca}</head>", 1), mimetype="text/html")
    # A página carrega o token; deixá-la em cache o deixaria em disco e o manteria válido
    # depois que o app fechasse e sorteasse outro.
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


@app.get("/<path:recurso>")
def estatico(recurso: str):
    from flask import send_from_directory
    return send_from_directory(DIST, recurso)
