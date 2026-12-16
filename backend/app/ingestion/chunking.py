"""Chunking recursivo con offsets reales sobre el texto original."""
from dataclasses import dataclass

DEFAULT_SEPARATORS = ["\n\n", "\n", ". ", " ", ""]


@dataclass
class Chunk:
    index: int
    text: str
    start: int
    end: int  # exclusivo


def _split(text, s, e, size, overlap, seps):
    """Divide text[s:e] en rangos (start, end) de a lo sumo `size` caracteres."""
    if e - s <= size:
        return [(s, e)]
    sep = next((x for x in seps if x and x in text[s:e]), None)
    if sep is None:  # corte duro con ventanas solapadas
        out, i = [], s
        while True:
            j = min(i + size, e)
            out.append((i, j))
            if j == e:
                return out
            i += size - overlap
    rest = seps[seps.index(sep) + 1:]
    out, i = [], s
    while i < e:
        j = text.find(sep, i, e)
        j = e if j < 0 else j + len(sep)  # el separador queda pegado a la pieza previa
        out += _split(text, i, j, size, overlap, rest)
        i = j
    return out


def recursive_chunk(text, chunk_size, chunk_overlap, separators=DEFAULT_SEPARATORS):
    if chunk_size <= 0 or chunk_overlap < 0 or chunk_overlap >= chunk_size:
        raise ValueError("requiere 0 <= chunk_overlap < chunk_size")
    spans, cur = [], []
    for p in _split(text, 0, len(text), chunk_size, chunk_overlap, list(separators)):
        if cur and p[1] - cur[0][0] > chunk_size:
            spans.append((cur[0][0], cur[-1][1]))
            # conserva la cola de piezas que cabe en el solape
            while cur and (cur[-1][1] - cur[0][0] > chunk_overlap or p[1] - cur[0][0] > chunk_size):
                cur.pop(0)
        cur.append(p)
    if cur:
        spans.append((cur[0][0], cur[-1][1]))
    chunks = []
    for s, e in spans:
        raw = text[s:e]
        s += len(raw) - len(raw.lstrip())
        e -= len(raw) - len(raw.rstrip())
        if s < e:
            chunks.append(Chunk(len(chunks), text[s:e], s, e))
    return chunks
