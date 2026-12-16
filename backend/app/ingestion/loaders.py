import re
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Literal

from pypdf import PdfReader

MIN_TEXT_CHARS = 20
_NO_TEXT_MSG = (
    "El documento no contiene texto extraíble; si es un PDF escaneado "
    "se requiere OCR, no soportado en esta versión."
)


class UnsupportedFileType(ValueError):
    pass


class NoExtractableText(ValueError):
    pass


@dataclass
class LoadedDocument:
    text: str
    file_type: Literal["pdf", "txt", "md"]
    pages: int | None
    page_offsets: list[int] | None


def clean_text(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"-\n(?=[a-zñáéíóúü])", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = "\n".join(line.strip() for line in text.split("\n"))
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _load_pdf(data: bytes, clean: bool) -> tuple[str, int, list[int]]:
    try:
        reader = PdfReader(BytesIO(data))
        pages = [p.extract_text() or "" for p in reader.pages]
    except Exception as e:  # pypdf lanza varios tipos según el daño
        raise NoExtractableText(f"No se pudo leer el PDF (corrupto o inválido): {e}") from e
    if clean:
        pages = [clean_text(p) for p in pages]
    offsets, pos = [], 0
    for p in pages:
        offsets.append(pos)
        pos += len(p) + 2  # separador "\n\n"
    return "\n\n".join(pages), len(pages), offsets


def load_document(filename: str, data: bytes, clean: bool = True) -> LoadedDocument:
    ext = Path(filename).suffix.lower()
    if ext not in (".pdf", ".txt", ".md"):
        raise UnsupportedFileType(f"Tipo de archivo no soportado: '{ext}'. Usa .pdf, .txt o .md.")
    file_type = ext[1:]
    pages = offsets = None
    if file_type == "pdf":
        text, pages, offsets = _load_pdf(data, clean)
    else:
        text = data.decode("utf-8", errors="replace")
        if clean:
            text = clean_text(text)
    if len(re.sub(r"\s", "", text)) < MIN_TEXT_CHARS:
        raise NoExtractableText(_NO_TEXT_MSG)
    return LoadedDocument(text, file_type, pages, offsets)
