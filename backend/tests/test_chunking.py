"""T3: chunking recursivo."""
import pytest

from app.ingestion.chunking import DEFAULT_SEPARATORS, Chunk, recursive_chunk

pytestmark = pytest.mark.unit


def _words(n_chars: int, seed: int = 0) -> str:
    out, i = [], seed
    while sum(len(w) + 1 for w in out) < n_chars:
        out.append("w" + str(i) * (i % 7 + 1))
        i += 1
    return " ".join(out)[:n_chars].rstrip()


def _structured(n_paragraphs: int = 12) -> str:
    paras = []
    for p in range(n_paragraphs):
        lines = [f"{_words(120, p * 10 + k)}. {_words(80, p + k)}." for k in range(3)]
        paras.append("\n".join(lines))
    return "\n\n".join(paras)


TEXTS = {
    "structured": _structured(),
    "continuous": _words(3000),
    "mixed": _structured(4) + " " + _words(1500, 3),
}
PARAMS = [(100, 0), (200, 20), (500, 75), (500, 100), (800, 150)]
GRID = [(t, s, o) for t in TEXTS for s, o in PARAMS]
IDS = [f"{t}-{s}-{o}" for t, s, o in GRID]


def test_default_separators():
    assert DEFAULT_SEPARATORS == ["\n\n", "\n", ". ", " ", ""]


@pytest.mark.parametrize("name,size,overlap", GRID, ids=IDS)
def test_c1_size_and_non_empty(name, size, overlap):
    chunks = recursive_chunk(TEXTS[name], size, overlap)
    assert chunks
    for c in chunks:
        assert len(c.text) <= size
        assert c.text.strip() != ""


@pytest.mark.parametrize("name,size,overlap", GRID, ids=IDS)
def test_c2_offsets_and_index(name, size, overlap):
    text = TEXTS[name]
    chunks = recursive_chunk(text, size, overlap)
    assert [c.index for c in chunks] == list(range(len(chunks)))
    for c in chunks:
        assert isinstance(c, Chunk)
        assert text[c.start:c.end] == c.text


@pytest.mark.parametrize("name,size,overlap", GRID, ids=IDS)
def test_c3_overlap_bounded(name, size, overlap):
    chunks = recursive_chunk(TEXTS[name], size, overlap)
    for prev, cur in zip(chunks, chunks[1:]):
        assert max(0, prev.end - cur.start) <= overlap


@pytest.mark.parametrize("name", list(TEXTS))
def test_c3_zero_overlap_means_none(name):
    chunks = recursive_chunk(TEXTS[name], 200, 0)
    for prev, cur in zip(chunks, chunks[1:]):
        assert prev.end <= cur.start


def test_c3_continuous_text_overlaps():
    text = _words(3000)
    assert "\n" not in text
    chunks = recursive_chunk(text, 500, 75)
    assert len(chunks) > 1
    for prev, cur in zip(chunks, chunks[1:]):
        assert prev.end - cur.start > 0


@pytest.mark.parametrize("name,size,overlap", GRID, ids=IDS)
def test_c4_non_whitespace_covered(name, size, overlap):
    text = TEXTS[name]
    chunks = recursive_chunk(text, size, overlap)
    covered = bytearray(len(text))
    for c in chunks:
        covered[c.start:c.end] = b"\x01" * (c.end - c.start)
    missing = [i for i, ch in enumerate(text) if not ch.isspace() and not covered[i]]
    assert missing == []


def test_c5_prefers_paragraph_separator():
    p1, p2 = _words(300, 1), _words(300, 50)
    chunks = recursive_chunk(p1 + "\n\n" + p2, 500, 75)
    assert [c.text for c in chunks] == [p1, p2]


def test_c6_hard_cut_without_separators():
    text = "x" * 1200
    chunks = recursive_chunk(text, 500, 0)
    assert len(chunks) == 3
    assert "".join(c.text for c in chunks) == text


@pytest.mark.parametrize(
    "size,overlap", [(100, 100), (100, 150), (0, 0), (-5, 0), (100, -1)]
)
def test_c7_invalid_params(size, overlap):
    with pytest.raises(ValueError):
        recursive_chunk("hola mundo", size, overlap)


def test_c8_deterministic():
    text = TEXTS["mixed"]
    assert recursive_chunk(text, 300, 40) == recursive_chunk(text, 300, 40)


@pytest.mark.parametrize("text", ["", "   ", "\n\n \t\n"])
def test_empty_or_blank_returns_empty(text):
    assert recursive_chunk(text, 500, 75) == []


# --- T3b: solape real en prosa y ventana redundante ---

def _prose(n_chars: int = 3000) -> str:
    sents, total, i = [], 0, 0
    while total < n_chars:
        target = 120 + (i * 37) % 81  # 120-200
        words, n = [], 0
        while n < target - 8:
            w = "p" + "abcdefg"[: (i + len(words)) % 7 + 1]
            words.append(w)
            n += len(w) + 1
        s = " ".join(words) + ". "
        sents.append(s)
        total += len(s)
        i += 1
    return "".join(sents)


@pytest.mark.parametrize("overlap", [50, 75, 100])
def test_prose_overlap_real_y_en_limite_de_palabra(overlap):
    text = _prose()
    chunks = recursive_chunk(text, 500, overlap)
    assert len(chunks) > 3
    for prev, cur in zip(chunks, chunks[1:]):
        ov = prev.end - cur.start
        assert 0 < ov <= overlap, f"solape={ov} en chunk {cur.index}"
        assert cur.start == 0 or text[cur.start - 1].isspace()


@pytest.mark.parametrize("n", [501, 520, 575, 576])
def test_corte_duro_sin_ventana_redundante(n):
    text = "x" * n
    chunks = recursive_chunk(text, 500, 75)
    for prev, cur in zip(chunks, chunks[1:]):
        assert cur.end > prev.end
    covered = set()
    for c in chunks:
        covered.update(range(c.start, c.end))
    assert covered == set(range(n))
