"""Cena do repouso (Estúdio) — validação e defaults (contrato v3.1).

Uma cena = `slides` (a ordem da roda) + `style` (camada de fundo, transição,
tempos). Funções puras: recebem o JSON do Estúdio, devolvem a cena limpa ou
levantam SceneError(campo, motivo). Incidentes abertos NÃO são slide: o
grammar sempre os injeta primeiro.
"""

import re

BG_MODES = ("none", "matrix", "stars", "sparkle", "waves", "rain")
TRANSITIONS = ("push", "slide", "fade", "wipe", "cut")
PAYMENT_HERALDS = ("jackpot", "bag", "dollar", "coins", "classic")   # aprovado 16/10: jackpot
SLIDE_KINDS = ("clock", "today", "metric", "text")
ICONS = ("money", "chart", "users", "alert", "clock", "star", "target", "heart", "none")
# ícone automático por métrica (o Estúdio pode trocar por slide)
METRIC_ICONS = {"mrr": "chart", "arr": "chart", "active_customers": "users",
                "inadimplentes": "alert", "churn": "alert", "trips_today": "target"}
MAX_SLIDES = 8

DEFAULT_STYLE = {
    "bg": None, "transition": "push", "trans_ms": 600, "slot_ms": 6000,
    "outline": True, "celebrate": True, "payment_herald": "jackpot",
}


def default_icon(slide):
    kind = slide.get("kind")
    if kind == "today":
        return "money"
    if kind == "text":
        return "star"
    if kind == "metric":
        return METRIC_ICONS.get(slide.get("metric"), "chart")
    return None


def default_slides(metrics=("mrr", "active_customers", "inadimplentes")):
    out = [{"id": "clock", "kind": "clock"}, {"id": "today", "kind": "today"}]
    for m in metrics:
        out.append({"id": f"m-{m}", "kind": "metric", "metric": m, "spark": m == "mrr"})
    return out


class SceneError(Exception):
    def __init__(self, field, reason):
        super().__init__(f"{field}: {reason}")
        self.field = field
        self.reason = reason


def _int(v, field, lo, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise SceneError(field, "precisa ser um número")
    return max(lo, min(hi, int(v)))


def _color(v, field):
    if v is None:
        return None
    if not (isinstance(v, (list, tuple)) and len(v) == 3):
        raise SceneError(field, "cor precisa ser [r, g, b]")
    return [_int(c, field, 0, 255) for c in v]


def _short(v, field, n):
    s = re.sub(r"\s+", " ", str(v or "")).strip()
    if len(s) > n:
        raise SceneError(field, f"até {n} caracteres (o painel tem 64 px)")
    return s


def bg(v, field="bg"):
    """None/'none' = sem fundo."""
    if v is None:
        return None
    if not isinstance(v, dict):
        raise SceneError(field, "fundo inválido")
    mode = v.get("mode", "none")
    if mode not in BG_MODES:
        raise SceneError(f"{field}.mode", "efeito de fundo desconhecido")
    if mode == "none":
        return None
    r, g, b = _color(v.get("color") or [v.get("r", 0), v.get("g", 255), v.get("b", 70)], f"{field}.color")
    return {"mode": mode, "r": r, "g": g, "b": b,
            "dim": _int(v.get("dim", 35), f"{field}.dim", 5, 100),
            "speed": _int(v.get("speed", 100), f"{field}.speed", 10, 400)}


def style(v):
    v = v or {}
    if not isinstance(v, dict):
        raise SceneError("style", "formato inválido")
    t = v.get("transition", DEFAULT_STYLE["transition"])
    if t not in TRANSITIONS:
        raise SceneError("style.transition", "transição desconhecida")
    return {
        "bg": bg(v.get("bg"), "style.bg"),
        "transition": t,
        "trans_ms": _int(v.get("trans_ms", 600), "style.trans_ms", 150, 2000),
        "slot_ms": _int(v.get("slot_ms", 6000), "style.slot_ms", 2000, 30000),
        "outline": bool(v.get("outline", True)),
        "celebrate": bool(v.get("celebrate", True)),
        "payment_herald": _herald(v.get("payment_herald", DEFAULT_STYLE["payment_herald"])),
    }


def _herald(v):
    if v not in PAYMENT_HERALDS:
        raise SceneError("style.payment_herald", "abertura de pagamento desconhecida")
    return v


def slides(v):
    if not isinstance(v, list) or not v:
        raise SceneError("slides", "a roda precisa de pelo menos 1 tela")
    if len(v) > MAX_SLIDES:
        raise SceneError("slides", f"no máximo {MAX_SLIDES} telas (a roda fica longa demais)")
    out = []
    for i, s in enumerate(v):
        f = f"slides[{i}]"
        if not isinstance(s, dict):
            raise SceneError(f, "formato inválido")
        kind = s.get("kind")
        if kind not in SLIDE_KINDS:
            raise SceneError(f"{f}.kind", "tipo de tela desconhecido")
        item = {"id": _short(s.get("id") or f"{kind}-{i}", f"{f}.id", 40), "kind": kind}
        if kind == "metric":
            m = str(s.get("metric") or "")
            if not re.fullmatch(r"[a-z0-9_]{1,24}", m):
                raise SceneError(f"{f}.metric", "nome de métrica inválido")
            item["metric"] = m
            item["spark"] = bool(s.get("spark"))
            if s.get("goal") not in (None, 0, ""):
                # meta no MESMO unit do valor (moeda = centavos): barra de
                # progresso + marcos a cada 10% a partir de 50%
                item["goal"] = _int(s.get("goal"), f"{f}.goal", 1, 10**13)
        if kind == "text":
            item["label"] = _short(s.get("label"), f"{f}.label", 10).upper()
            item["text"] = _short(s.get("text"), f"{f}.text", 11)
            item["context"] = _short(s.get("context"), f"{f}.context", 10)
            if not item["text"]:
                raise SceneError(f"{f}.text", "o texto é obrigatório")
        if s.get("icon") is not None and kind != "clock":
            if s["icon"] not in ICONS:
                raise SceneError(f"{f}.icon", "ícone desconhecido")
            item["icon"] = s["icon"]
        if s.get("color") is not None and kind != "clock":
            item["color"] = _color(s.get("color"), f"{f}.color")
        if "bg" in s:
            item["bg"] = bg(s.get("bg"), f"{f}.bg")
        if s.get("ms") is not None:
            item["ms"] = _int(s.get("ms"), f"{f}.ms", 2000, 30000)
        out.append(item)
    return out


def scene(body, current):
    """Mescla o que veio com a cena atual (campos ausentes ficam como estão)."""
    sl = slides(body["slides"]) if "slides" in body else current["slides"]
    st = style(body["style"]) if "style" in body else current["style"]
    age = _int(body.get("max_age_h", current["max_age_h"]), "max_age_h", 1, 72)
    return {"slides": sl, "style": st, "max_age_h": age,
            "metrics": [s["metric"] for s in sl if s["kind"] == "metric"]}


# ── biblioteca + agenda (v3.4) ─────────────────────────────────────────────

DEFAULT_NAME = "Padrão"
MAX_SCHEDULE = 20
_HHMM = re.compile(r"([01]\d|2[0-3]):([0-5]\d)")


def scene_name(v):
    n = re.sub(r"\s+", " ", str(v or "")).strip()
    if not 1 <= len(n) <= 24:
        raise SceneError("name", "1–24 caracteres")
    return n


def _minutes(v, field):
    m = _HHMM.fullmatch(str(v or ""))
    if not m:
        raise SceneError(field, "HH:MM (24h)")
    return int(m.group(1)) * 60 + int(m.group(2))


def schedule(entries, names):
    """Valida a agenda. `names` = cenas existentes (Padrão sempre vale)."""
    if not isinstance(entries, list):
        raise SceneError("entries", "a agenda precisa ser uma lista")
    if len(entries) > MAX_SCHEDULE:
        raise SceneError("entries", f"no máximo {MAX_SCHEDULE} horários")
    out = []
    for i, e in enumerate(entries):
        f = f"entries[{i}]"
        if not isinstance(e, dict):
            raise SceneError(f, "formato inválido")
        sc = str(e.get("scene") or "")
        if sc != DEFAULT_NAME and sc not in names:
            raise SceneError(f"{f}.scene", f"cena '{sc}' não existe")
        days = e.get("days")
        if not isinstance(days, list) or not days or not all(
                isinstance(d, int) and not isinstance(d, bool) and 0 <= d <= 6 for d in days):
            raise SceneError(f"{f}.days", "lista de 0 (seg) a 6 (dom), não vazia")
        _minutes(e.get("start"), f"{f}.start"), _minutes(e.get("end"), f"{f}.end")
        out.append({"id": str(e.get("id") or f"e{i}")[:40], "scene": sc,
                    "days": sorted(set(days)), "start": e["start"], "end": e["end"]})
    return out


def entry_matches(e, lt):
    """lt = time.struct_time local. Faixa com fim < início atravessa a meia-noite
    e pertence ao DIA EM QUE COMEÇOU (sex 22:00–07:00 cobre sáb 06:00)."""
    now_m = lt.tm_hour * 60 + lt.tm_min
    s, en = _minutes(e["start"], "start"), _minutes(e["end"], "end")
    day = lt.tm_wday
    if s == en:  # início = fim: o dia inteiro
        return day in e["days"]
    if s < en:
        return day in e["days"] and s <= now_m < en
    return (day in e["days"] and now_m >= s) or (((day - 1) % 7) in e["days"] and now_m < en)


def entry_until(e, now_ts, lt):
    """Epoch em que a faixa ativa termina (dia inteiro: fim do dia)."""
    en = _minutes(e["end"], "end")
    if en == _minutes(e["start"], "start"):
        en = 0
    now_m = lt.tm_hour * 60 + lt.tm_min
    delta = (en - now_m) % (24 * 60) or 24 * 60
    return int(now_ts - lt.tm_sec + delta * 60)
