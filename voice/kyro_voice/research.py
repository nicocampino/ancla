"""Búsqueda en internet con la herramienta `web_search` de OpenJarvis.

Por defecto OpenJarvis usa el nivel gratuito de You.com (sin cuenta, limitado por conexión) y, si
falla, DuckDuckGo. Lo que se envía es solo el texto de la búsqueda.
"""

from __future__ import annotations

import concurrent.futures
import re
from urllib.parse import urlparse

SOURCE = re.compile(r"^###\s*(.+?)\s*\n\s*Source:\s*(\S+)", re.M)
_pool = concurrent.futures.ThreadPoolExecutor(max_workers=1, thread_name_prefix="kyro-web")


def sources(text: str, limit: int = 3) -> list[dict]:
    """Título, dirección y sitio de cada resultado (en el formato de OpenJarvis)."""
    found = []
    for title, url in SOURCE.findall(text or ""):
        site = urlparse(url).netloc.removeprefix("www.")
        if url.startswith(("http://", "https://")) and site:
            found.append({"title": title[:120], "url": url, "site": site})
    return found[:limit]


class WebSearch:
    def __init__(self, max_results: int = 4, timeout: float = 12.0):
        self.max_results, self.timeout = max_results, timeout

    def __call__(self, query: str) -> tuple[str, list[dict]]:
        """(texto de los resultados, fuentes). Texto vacío si no hay nada o no responde a tiempo."""
        from openjarvis.tools.web_search import WebSearchTool

        tool = WebSearchTool(max_results=self.max_results)
        future = _pool.submit(tool.execute, query=query)
        try:
            result = future.result(timeout=self.timeout)
        except concurrent.futures.TimeoutError:
            return "", []
        text = result.content if result.success and result.content and "No results found" not in result.content else ""
        return text, sources(text)
