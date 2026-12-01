"""Lo que le pides a KYRO que recuerde («recuerda que…»).

Se guarda en el archivo de memoria de la persona de KYRO en OpenJarvis
(~/.openjarvis/personas/kyro/MEMORY.md). OpenJarvis añade ese archivo a cada conversación,
así que KYRO lo tiene presente al responder. Las líneas que escribas a mano se conservan.

La memoria automática de OpenJarvis está apagada: con el modelo pequeño guardaba frases sueltas
de la conversación en vez de datos sobre ti.
"""

from __future__ import annotations

import re
import threading
from datetime import date
from pathlib import Path
from typing import Optional

from .wake import plain

DEFAULT_PATH = Path.home() / ".openjarvis" / "personas" / "kyro" / "MEMORY.md"
HEADER = ("# Memory\n\nThings the user asked KYRO to remember, in the user's own words "
          "(Spanish; \"I\" and \"my\" mean the user).\n\n")
ITEM = re.compile(r"^- (\d{4}-\d{2}-\d{2}): (.+)$")
STOP = set("que de del la el los las lo le un una y en a al con mi mis me se es por para".split())


def _tokens(text: str) -> set[str]:
    return {w[:5] for w in re.findall(r"[a-z0-9ñ]+", plain(text)) if w not in STOP and len(w) > 2}


class Memory:
    def __init__(self, path: Path = DEFAULT_PATH, max_items: int = 60):
        self.path = Path(path)
        self.max_items = max_items
        self._lock = threading.Lock()

    def _lines(self) -> list[str]:
        try:
            return self.path.read_text(encoding="utf-8").splitlines()
        except FileNotFoundError:
            return []

    def items(self) -> list[tuple[str, str]]:
        """(fecha, texto) de lo guardado, del más antiguo al más reciente."""
        return [(m.group(1), m.group(2)) for line in self._lines() if (m := ITEM.match(line))]

    def _write(self, lines: list[str]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        body = "\n".join(lines).strip("\n")
        if not body.startswith("# Memory"):
            body = HEADER + body
        elif "Things the user asked KYRO to remember" not in body:
            body = body.replace("# Memory", HEADER.rstrip("\n"), 1)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(body.rstrip("\n") + "\n", encoding="utf-8")
        tmp.replace(self.path)

    def add(self, text: str, today: Optional[date] = None) -> bool:
        """Guarda una cosa. False si ya estaba (o está vacía)."""
        text = re.sub(r"\s+", " ", text).strip().rstrip(".").strip()
        if not text:
            return False
        with self._lock:
            lines = self._lines()
            new = _tokens(text)
            for _, existing in self.items():
                if new and new == _tokens(existing):
                    return False
            lines.append(f"- {(today or date.today()).isoformat()}: {text}")
            # Si hay demasiadas, se quitan las más antiguas (las líneas escritas a mano no se tocan).
            item_lines = [i for i, line in enumerate(lines) if ITEM.match(line)]
            for i in reversed(item_lines[: max(0, len(item_lines) - self.max_items)]):
                del lines[i]
            self._write(lines)
            return True

    def forget(self, query: str) -> list[str]:
        """Quita lo que se parezca a `query`. Devuelve lo quitado."""
        wanted = _tokens(query)
        if not wanted:
            return []
        with self._lock:
            kept, removed = [], []
            for line in self._lines():
                m = ITEM.match(line)
                if m and len(wanted & _tokens(m.group(2))) >= max(1, round(len(wanted) * 0.6)):
                    removed.append(m.group(2))
                else:
                    kept.append(line)
            if removed:
                self._write(kept)
            return removed
