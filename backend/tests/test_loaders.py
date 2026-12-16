"""T2: extracción de texto y limpieza."""
import io

import pytest
from pypdf import PdfReader, PdfWriter

from app.ingestion.loaders import (
    NoExtractableText,
    UnsupportedFileType,
    clean_text,
    load_document,
)

pytestmark = pytest.mark.unit

P1 = "Hola pagina uno con bastante texto"
P2 = "Segunda pagina distinta contenido largo"


def make_pdf(page_texts: list[str]) -> bytes:
    """PDF mínimo hecho a mano (Helvetica, una línea por página)."""
    n = len(page_texts)
    objs = {1: b"<< /Type /Catalog /Pages 2 0 R >>"}
    kids = " ".join(f"{3 + i} 0 R" for i in range(n))
    objs[2] = f"<< /Type /Pages /Kids [{kids}] /Count {n} >>".encode()
    # contenidos: objetos n+3 .. 2n+2 ; fuente: 2n+3
    font = 3 + 2 * n
    for i, t in enumerate(page_texts):
        objs[3 + i] = (
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 {font} 0 R >> >> /Contents {3 + n + i} 0 R >>"
        ).encode()
        stream = f"BT /F1 12 Tf 72 720 Td ({t}) Tj ET".encode()
        objs[3 + n + i] = b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream"
    objs[font] = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
    out = b"%PDF-1.4\n"
    offsets = {}
    for k in sorted(objs):
        offsets[k] = len(out)
        out += b"%d 0 obj\n" % k + objs[k] + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for k in sorted(objs):
        out += b"%010d 00000 n \n" % offsets[k]
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return out


def test_helper_pdf_is_valid():
    r = PdfReader(io.BytesIO(make_pdf([P1, P2])))
    assert len(r.pages) == 2
    assert P1 in r.pages[0].extract_text()
    assert P2 in r.pages[1].extract_text()


def test_txt_literal():
    d = load_document("a.txt", b"Contenido de prueba suficientemente largo", clean=False)
    assert d.text == "Contenido de prueba suficientemente largo"
    assert (d.file_type, d.pages, d.page_offsets) == ("txt", None, None)


def test_md_literal():
    d = load_document("a.md", "# Título ñandú\n\nTexto largo de ejemplo aquí".encode(), clean=False)
    assert d.text == "# Título ñandú\n\nTexto largo de ejemplo aquí"
    assert (d.file_type, d.pages, d.page_offsets) == ("md", None, None)


def test_uppercase_extension():
    assert load_document("A.TXT", b"Contenido de prueba suficientemente largo").file_type == "txt"


def test_docx_unsupported():
    with pytest.raises(UnsupportedFileType):
        load_document("a.docx", b"x" * 100)


def test_pdf_pages_and_offsets():
    d = load_document("a.pdf", make_pdf([P1, P2]), clean=False)
    assert d.file_type == "pdf" and d.pages == 2
    assert len(d.page_offsets) == 2 and d.page_offsets[0] == 0
    assert P1 in d.text[: d.page_offsets[1]]
    assert d.text[d.page_offsets[1]:].lstrip().startswith(P2)


def test_pdf_without_text():
    w = PdfWriter()
    w.add_blank_page(width=612, height=792)
    buf = io.BytesIO()
    w.write(buf)
    with pytest.raises(NoExtractableText, match="OCR"):
        load_document("a.pdf", buf.getvalue())


def test_corrupt_pdf():
    with pytest.raises(NoExtractableText):
        load_document("a.pdf", b"esto no es un pdf" * 10)


def test_too_little_text():
    with pytest.raises(NoExtractableText):
        load_document("a.txt", b"  hola  \n mundo ")


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("a   b\t\tc", "a b c"),
        ("a\r\nb", "a\nb"),
        ("a\n\n\n\nb", "a\n\nb"),
        ("pala-\nbra", "palabra"),
        ("  hola \n", "hola"),
    ],
)
def test_clean_text_rules(raw, expected):
    assert clean_text(raw) == expected


def test_load_document_applies_clean():
    d = load_document("a.txt", b"Texto   con    espacios y pala-\nbra larga\r\nfin")
    assert d.text == "Texto con espacios y palabra larga\nfin"
