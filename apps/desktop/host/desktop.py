"""FILECITY — janela do aplicativo.

Sobe o servidor numa thread e abre uma janela nativa do sistema apontando pra ele. Sem
aba de navegador, sem barra de endereço, sem terminal visível quando lançado por
`pythonw.exe`.
"""
from __future__ import annotations

import socket
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import webview
from servidor import DIST, app


def _porta_livre() -> int:
    """Porta escolhida pelo sistema em vez de constante.

    Porta fixa colide quando duas janelas do FileCity abrem ao mesmo tempo, e o erro
    aparece como janela em branco — sintoma que não diz a causa.
    """
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main() -> None:
    if not (DIST / "index.html").exists():
        # Sem isto, a janela abriria em branco e pareceria defeito do app.
        print("dist/ não existe. Rode `npm run build` antes.", file=sys.stderr)
        sys.exit(1)

    porta = _porta_livre()

    threading.Thread(
        target=lambda: app.run(
            host="127.0.0.1", port=porta, debug=False, use_reloader=False, threaded=True,
        ),
        daemon=True,
    ).start()

    webview.create_window(
        "FileCity",
        f"http://127.0.0.1:{porta}",
        width=1600,
        height=900,
        min_size=(1100, 700),
        background_color="#0C0E12",
    )
    webview.start()


if __name__ == "__main__":
    main()
