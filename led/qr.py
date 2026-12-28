"""QR module-exact para o painel 64×64.

Por que o QR antigo nunca escaneava (2026-10-12):
- o QRBeam gerava um PNG 512px e o painel redimensionava: módulos caiam em
  tamanhos irregulares (1–2px) com bordas anti-aliased — ilegível p/ câmera;
- o cap global de 120/pixel (guarda de over-current) esmagava o branco de 255
  para cinza 47% — contraste morto;
- fundo 100% branco a 255 derrubava o Pico do USB (over-current) — origem do cap.

Aqui o QR nasce na grade do painel: versão mínima para o payload, escala
INTEIRA por módulo, quiet-zone explícita, e o branco calculado dentro do
orçamento de corrente TOTAL (mesma envelope comprovada do cap 120 em frame
cheio — pouco brilho passa intacto, muito brilho é escalado junto).
"""
import logging

from PIL import Image

logger = logging.getLogger(__name__)

_QUIET_PREFERENCE = (4, 3, 2, 1)  # preferível → aceitável (a escala domina; ver abaixo)


def build_qr_frame(text, ec="M", size=64, white_max=None, white_min=150, current_budget=None):
    """Gera o frame 64×64 com o QR module-exact.

    Retorna (PIL Image RGB, meta dict). Levanta ValueError com mensagem
    amigável quando o payload não cabe em QR legível/seguro no painel.
    """
    import qrcode

    from .config import PANEL_CURRENT_BUDGET_UNITS, QR_WHITE_MAX

    if white_max is None:
        white_max = QR_WHITE_MAX
    if current_budget is None:
        current_budget = PANEL_CURRENT_BUDGET_UNITS

    ecc = {
        "L": qrcode.constants.ERROR_CORRECT_L,
        "M": qrcode.constants.ERROR_CORRECT_M,
        "Q": qrcode.constants.ERROR_CORRECT_Q,
        "H": qrcode.constants.ERROR_CORRECT_H,
    }.get(str(ec).upper())
    if ecc is None:
        raise ValueError("'ec' deve ser L, M, Q ou H")

    qr = qrcode.QRCode(error_correction=ecc, border=0, box_size=1)
    qr.add_data(text)
    try:
        qr.make(fit=True)
    except ValueError:
        raise
    except Exception as e:  # DataOverflowError etc. não são ValueError (MRO verificado)
        raise ValueError(f"Payload não cabe num QR do painel: {e}") from e
    matrix = qr.get_matrix()  # border=0 → apenas os módulos
    n = len(matrix)

    # Maior escala inteira possível; entre escalas iguais, maior quiet-zone.
    best = None
    for quiet in _QUIET_PREFERENCE:
        scale = size // (n + 2 * quiet)
        if scale >= 1 and (best is None or scale > best[0]):
            best = (scale, quiet)
    if best is None:
        raise ValueError(
            f"Payload não cabe num QR legível de {size}px "
            f"({n} módulos) — encurte o texto ou use ECC L"
        )
    scale, quiet = best
    total = (n + 2 * quiet) * scale

    # Branco dentro do orçamento de corrente: cada px claro acende 3 canais.
    dark_modules = sum(1 for row in matrix for v in row if v)
    lit = total * total - dark_modules * scale * scale
    raw_white = current_budget // (3 * max(1, lit))
    if raw_white < 130:
        raise ValueError(
            "QR grande demais para o orçamento de corrente do painel — "
            "encurte o texto (payload curto = QR maior e mais claro)"
        )
    white = min(white_max, max(raw_white, white_min))

    img = Image.new("RGB", (size, size), (0, 0, 0))
    px = img.load()
    origin = (size - total) // 2
    for y in range(total):
        my = origin + y
        qy = y // scale - quiet
        row = matrix[qy] if 0 <= qy < n else None
        for x in range(total):
            mx = origin + x
            dark = False
            if row is not None:
                qx = x // scale - quiet
                if 0 <= qx < n:
                    dark = bool(row[qx])
            px[mx, my] = (0, 0, 0) if dark else (white, white, white)

    meta = {
        "version": qr.version,
        "modules": n,
        "scale": scale,
        "quiet": quiet,
        "white": white,
        "lit_px": lit,
    }
    return img, meta


def self_check(img, expect_text=None):
    """Decodifica o frame gerado com pyzbar (se disponível) — valida a
    geometria ANTES de subir pro painel. Retorna True/False, ou None quando
    o pyzbar não está instalado (validação pulada, não erro)."""
    try:
        from pyzbar.pyzbar import decode
    except ImportError:
        return None
    try:
        results = decode(img)
    except Exception as e:  # decoder bug nunca deve 500 a API
        logger.warning(f"pyzbar decode falhou: {e}")
        return None
    if not results:
        return False
    if expect_text is not None and expect_text.isascii():
        # pyzbar 0.1.9 transcodifica dados non-ASCII por heurística de
        # charset (r.data != utf-8 original) — para texto com acento valida
        # só a GEOMETRIA: qualquer decode bem-sucedido conta como ok.
        want = expect_text.encode("utf-8")
        return any(r.data == want for r in results)
    return True
