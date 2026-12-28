"""Formatter puro do wrapper — fatos estruturados → átomos de tela ≤10 chars.

Nenhum import de display/flask; testável em qualquer máquina (tests/test_formatter.py).
Regra de ouro: o caller manda NÚMERO
e NOME COMPLETO; o painel decide a string. Hero é magnitude (BC-safe, sem
símbolo), contexto é exatidão.
"""

import unicodedata

# Charset da _BC_FONT do animator (dígitos + pontuação + k/K/M/R/S/$ + espaço).
# Glifos fora disso caem na fonte 8x8 built-in — hero SEMPRE é BC-safe.
BC_SAFE = set("0123456789 :/.-+%,kKMR$S")

# Paleta fixa (spec §0.6) — o painel ensina o olho do escritório.
PALETTE = {
    "green": (0, 255, 70),      # dinheiro entrando / marco / resolvido
    "blue": (50, 150, 255),     # cliente
    "red": (255, 40, 40),       # EXCLUSIVAMENTE incidente crítico
    "orange": (255, 150, 30),   # warn / saída / refund
    "purple": (180, 70, 255),   # pessoal / lembrete
    "warm": (235, 225, 180),    # relógio / neutro
}

# labels (§2.1.f) — caller manda código de máquina, painel traduz.
LABELS = {
    "mrr": "MRR",
    "active_customers": "ATIVOS",
    "trips_today": "VIAGENS",
    "pnl": "PNL",
    "churn": "CHURN",
    "arr": "ARR",
    "inadimplentes": "ATRASO",
    "ga_hoje": "SITE",
}

# substantivo do contexto quando não há variação (nunca repetir o rótulo:
# "ATIVOS / 200 / ATIVOS" virou "ATIVOS / 200 / CLIENTES")
METRIC_NOUN = {
    "active_customers": "CLIENTES",
    "inadimplentes": "CLIENTES",
    "trips_today": "HOJE",
    "ga_hoje": "VISITAS",
    "churn": "NO MÊS",
}

# glyphs BC-safe por type (§2.1.g) — ≤3 chars.
GLYPHS = {
    "payment_brl": "R$",
    "payment_usd": "$",
    "customer": "+1",
    "refund": "-$",
    "milestone": "%",      # o grammar troca pelo degrau ("50%")
    "resolved": "✓",       # glifo próprio na _BC_FONT (v3.5)
    "catchup": "R$",
    "alert": "!",          # aviso laranja (v3.5)
}


def width_class(s):
    """S≤3 / M≤5 / L≤10 / XL>10 — layout escolhe escala sem medir de novo."""
    n = len(s)
    if n <= 3:
        return "S"
    if n <= 5:
        return "M"
    if n <= 10:
        return "L"
    return "XL"


def bc_safe(s):
    """True se toda string cabe na _BC_FONT (hero/glyph são garantidos assim)."""
    return all(c in BC_SAFE for c in s)


def _strip_accents(s):
    return "".join(
        c for c in unicodedata.normalize("NFD", s)
        if unicodedata.category(c) != "Mn"
    )


def _compact(value, suffix_char):
    """value≥1000 → '3,9K' / '100K' / '12,5K' (vírgula pt-BR, sem .0)."""
    if value < 1000:
        return str(value)
    units = [("B", 1_000_000_000), ("M", 1_000_000), ("K", 1000)]
    for suffix, div in units:
        if value >= div:
            v = value / div
            if v >= 100:                      # 118200 → 118K (sem decimal)
                return f"{int(v + 0.5)}{suffix}"
            if v == int(v):                   # 4000 → 4K (proibido 4,0K)
                return f"{int(v)}{suffix}"
            trunc = int(v * 10) / 10          # 2,45K → 2,4K (trunca, não arredonda)
            return f"{trunc:.1f}".replace(".", ",") + suffix
    return str(value)  # unreachable


def fmt_money(amount_minor, currency="BRL", slot="hero"):
    """amount_minor em CENTAVOS. hero=magnitude BC-safe; contexto=exatidão.

    hero: sem símbolo (moeda vive no glyph/kicker/contexto), centavos nunca,
    sufixo K/M nunca cai. contexto: agrupamento pt-BR, símbolo de 1 char no
    máximo (R$ é a exceção), ≥1M compacta (R$ 1,2M).
    """
    negative = amount_minor < 0
    units = abs(amount_minor) // 100  # centavos NUNCA no hero
    sign = "-" if negative else ""

    if slot in ("digest", "web"):
        # Até três algarismos, sem arredondar para o próximo patamar.
        # Trabalhar em inteiros evita que 1.150 vire 1.14K.
        prefix = "R$ " if slot == "web" else ""
        units = (abs(amount_minor) + 50) // 100 if units < 1000 else units
        for scale, suffix in ((1_000_000_000, "B"), (1_000_000, "M"), (1000, "K")):
            if units >= scale:
                whole, remainder = divmod(units, scale)
                digits = max(0, 3 - len(str(whole)))
                fraction = str(remainder * 10**digits // scale).zfill(digits).rstrip("0")
                decimal = "." + fraction if fraction else ""
                return f"{prefix}{sign}{whole}{decimal}{suffix}"
        return f"{prefix}{sign if units else ''}{units}"

    if slot == "hero":
        return sign + _compact(units, "K")

    # contexto (fonte 8x8 — acentos ok). Compacta só ≥100K ('R$ 118K');
    # abaixo disso agrupamento completo ('R$ 12.540') — exatidão primeiro.
    symbol = {"BRL": "R$", "USD": "$", "EUR": "€", "GBP": "£"}.get(currency, "")
    if currency != "BRL":
        symbol = symbol[:1]  # £/€ de 1 char; R$ fica inteiro
    if units >= 100_000:
        return f"{symbol} {_compact(units, 'K')}"
    grouped = f"{units:,}".replace(",", ".")
    return f"{symbol} {grouped}" if symbol else grouped


def _tokens_no_accents(full):
    return _strip_accents(full).upper().split()


LEGAL_SUFFIXES = {"LTDA", "S/A", "SA", "ME", "EIRELI", "PARTICIPACOES", "EPP", "MEI"}
GENERIC_WORDS = {
    "TRANSPORTADORA", "TRANSPORTES", "TRANSPORTE", "LOGISTICA", "DISTRIBUIDORA",
    "VIA", "EXPRESSA", "CARGOS", "CARGAS", "COMERCIO", "SERVICOS", "INDUSTRIA",
}
# palavras que nunca são a marca ("Rota Sul Demo" virava "SUL")
WEAK_WORDS = {"SUL", "NORTE", "NORDESTE", "LESTE", "OESTE", "BRASIL", "BR", "SP", "RJ",
              "MG", "PR", "SC", "RS", "LOG", "GRUPO", "IND", "COM", "SERV"}
CONNECTORS = {"E", "DE", "DO", "DA", "DOS", "DAS", "EM", "NO", "NA"}


def fmt_name(full, slot="ctx10"):
    """'Transportadora Solarium LTDA' → ctx10 'SOLARIUM' · 'Rota Sul Demo' →
    'ROTA' · pessoa física → primeiro nome ('Alicia Demo' → 'ALICIA'; v2
    devolvia o sobrenome). marquee 'Transp. Solarium'.

    hero5 morreu: abreviar nome para 5 letras ("SOLAR.") misturava as duas
    fontes no herói e não dizia quem era — nome vai no contexto, inteiro."""
    if not full or not full.strip():
        return ""
    toks = _tokens_no_accents(full)
    # iniciais ("A.") nunca são nome; abreviação com ponto ("LOGIST.") é genérica
    content = [t for t in toks if t not in LEGAL_SUFFIXES and t not in CONNECTORS
               and len(t.rstrip(".")) > 1]
    if not content:
        return ""
    has_legal = len(content) < len(toks)
    non_generic = [t for t in content if t not in GENERIC_WORDS and not t.endswith(".")]
    has_generic = len(non_generic) < len(content) and bool(non_generic)
    is_person = not has_legal and not has_generic and len(content) <= 4

    if slot == "marquee":
        brand = (non_generic or content)[-1]
        if has_generic and non_generic:
            mod = next(t for t in content if t in GENERIC_WORDS)
            mod_ab = mod[:6] + "." if len(mod) > 6 else mod
            return f"{mod_ab.title()} {brand.title()}"
        first = content[0].title()
        return first if is_person else f"{first} {brand.title()}"

    limit = 5 if slot == "hero5" else 10
    if is_person:
        return content[0][:limit]
    strong = [t for t in (non_generic or content) if t not in WEAK_WORDS] or (non_generic or content)
    # junta as palavras fortes da esquerda p/ direita enquanto couber
    out = strong[0][:limit]
    for t in strong[1:]:
        if len(out) + 1 + len(t) > limit:
            break
        out += " " + t
    return out


_REASONS = [  # (regex, veredito ≤10) — lista FECHADA, verbo primeiro
    (r"n.o tem conta|sem conta", "SEM CONTA"),          # payment monitor
    (r"boas.vindas|welcome", "BOAS-VINDA"),
    (r"webhook", "WEBHOOK"),
    (r"integra..o.*parad|sync", "SYNC PAROU"),
    (r"5\d\d|5xx", "ERRO 5XX"),
    (r"fora do ar|sem resposta|down|unreachable|no healthy|sem alvos", "FORA DO AR"),
    (r"mudo|sem sinal|heartbeat|metricas pararam|m.tricas pararam", "SEM SINAL"),
    (r"agendador|ticker", "PAROU"),
    (r"lent|latenc|lat.ncia|p95|slow", "LENTO"),
    (r"atras", "ATRASO"),
    (r"disco|disk|storage|estrangulad|iops|vaz.o", "DISCO"),
    (r"mem.ria|memory|swap", "MEMÓRIA"),
    (r"cpu|credito|cr.dito", "CPU"),
    (r"pool|conex|connection|sess", "CONEXÕES"),
    (r"build/publish falhou", "FALHA PUB"),
    (r"falh|fail|error|erro|timeout", "FALHOU"),
]


def short_reason(text):
    """Motivo do incidente em ≤10 chars, verbo/veredito primeiro.
    'checkout 5xx' → 'ERRO 5XX' · 'demo-weekly-blog falhou' → 'FALHOU'.
    Sem casar a lista: corta na fronteira de palavra (nunca 'CHECKOUT 5')."""
    import re as _re
    t = (text or "").strip()
    low = _strip_accents(t).lower()
    for rx, verdict in _REASONS:
        if _re.search(rx, low):
            return verdict
    return cut10(t.upper())


def cut10(text, limit=10):
    """Corta na fronteira de palavra/hífen; nunca sobra pedaço < 3 letras."""
    t = " ".join((text or "").split())
    if len(t) <= limit:
        return t
    cut = max(t.rfind(" ", 0, limit + 1), t.rfind("-", 0, limit + 1))
    if cut >= 3:
        return t[:cut].rstrip(" -")
    return t[:limit]

def fmt_delta(pct, window=None):
    """'+12%' — sinal sempre; 1 decimal só se |δ|<10; janela ≤4 chars."""
    if pct is None:
        return ""
    if abs(pct) < 10 and pct != int(pct):
        txt = f"{pct:+.1f}".replace(".", ",")
    else:
        txt = f"{int(round(pct)):+d}"
    w = {"mom": "MÊS", "wow": "SEM", "dod": "HOJE", "target": "META", "mtd": "MÊS"}.get(window or "", "")
    return f"{txt}% {w}".strip() if w else f"{txt}%"


def fmt_count(n):
    """Cru até 9.999; compacta só ≥10.000 — SEM decimal ('12K', não '12,5K')."""
    n = int(n)
    if n < 10_000:
        return str(n)
    for suffix, div in (("B", 1_000_000_000), ("M", 1_000_000), ("K", 1000)):
        if n >= div:
            return f"{int(n / div + 0.5)}{suffix}"  # half-up, sem decimal
    return str(n)


def fmt_rel(ts, now=None):
    """AGORA / 5MIN / 2H / 2D (passado) · EM 20MIN (futuro)."""
    import time as _t
    now = now if now is not None else _t.time()
    d = ts - now
    if abs(d) < 60:
        return "AGORA"
    if d > 0:
        if d < 3600:
            return f"EM {int(d // 60)}MIN"
        if d < 86400:
            return f"EM {int(d // 3600)}H"
        return f"EM {int(d // 86400)}D"
    d = -d
    if d < 3600:
        return f"{int(d // 60)}MIN"
    if d < 86400:
        return f"{int(d // 3600)}H"
    return f"{int(d // 86400)}D"


def fmt_hhmm(ts, tz_offset_seconds=0):
    """'14:30' BC-safe — hero de reminder."""
    import time as _t
    lt = _t.gmtime(ts + tz_offset_seconds)
    return f"{lt.tm_hour:02d}:{lt.tm_min:02d}"
