"""Tabela de testes do formatter — spec §2.1 completa. Roda em qualquer lugar."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from led.formatter import (  # noqa: E402
    fmt_money, fmt_name, fmt_delta, fmt_count, fmt_rel, width_class, bc_safe,
    GLYPHS, LABELS,
)


def test_fmt_money_hero():
    # tabela oficial da spec §2.1.a
    assert fmt_money(390000, "BRL", "hero") == "3,9K"
    assert fmt_money(89000, "BRL", "hero") == "890"
    assert fmt_money(1254000, "BRL", "hero") == "12,5K"
    assert fmt_money(11820000, "BRL", "hero") == "118K"
    assert fmt_money(124000000, "BRL", "hero") == "1,2M"
    assert fmt_money(-245000, "BRL", "hero") == "-2,4K"
    # proibições: .0K não existe; sufixo nunca cai
    assert fmt_money(400000, "BRL", "hero") == "4K"
    assert fmt_money(0, "BRL", "hero") == "0"
    assert fmt_money(99900, "BRL", "hero") == "999"  # centavos nunca sobem


def test_fmt_money_hero_bc_safe():
    for minor in [0, 99999, 390000, 1254000, 124000000, -245000, 9876543210]:
        assert bc_safe(fmt_money(minor, "BRL", "hero")), minor


def test_fmt_money_context():
    assert fmt_money(390000, "BRL", "context") == "R$ 3.900"
    assert fmt_money(89000, "BRL", "context") == "R$ 890"
    assert fmt_money(1254000, "BRL", "context") == "R$ 12.540"
    assert fmt_money(11820000, "BRL", "context") == "R$ 118K"
    assert fmt_money(124000000, "BRL", "context") == "R$ 1,2M"
    assert fmt_money(12700, "USD", "context") == "$ 127"  # símbolo 1 char só


def test_fmt_name():
    # hero5 ("SOLAR.") morreu na revisão de 15/10: nome vai inteiro no contexto
    assert fmt_name("Transportadora Solarium LTDA", "ctx10") == "SOLARIUM"
    assert fmt_name("Transportadora Solarium LTDA", "marquee") == "Transp. Solarium"
    assert fmt_name("Alex Demo", "ctx10") == "ALEX"      # pessoa física = 1º nome
    assert fmt_name("Alicia Demo", "ctx10") == "ALICIA"       # v2 devolvia "DEMO"
    assert fmt_name("Rota Sul Demo", "ctx10") == "ROTA"         # v2 devolvia "SUL"
    assert fmt_name("A. Horizonte Azul", "ctx10") == "HORIZONTE"
    assert fmt_name("XYZ Brasil", "ctx10") == "XYZ"
    assert fmt_name("Orbita Logística e Participações SA", "ctx10") == "ORBITA"


def test_short_reason_is_a_verdict_not_a_fragment():
    from led.formatter import short_reason, cut10
    assert short_reason("checkout 5xx") == "ERRO 5XX"           # v2: "CHECKOUT 5"
    assert short_reason("demo-weekly-blog falhou") == "FALHOU"    # v2: "demo-weekly-"
    assert short_reason("Pagou e NÃO tem conta no Server") == "SEM CONTA"
    assert short_reason("sem sinal") == "SEM SINAL"
    assert cut10("CHURN-REVERSIVEL") == "CHURN"
    assert all(len(short_reason(x)) <= 10 for x in ("a" * 40, "api fora do ar", "x y z w q r s t"))


def test_fmt_delta():
    assert fmt_delta(12, "mom") == "+12% MÊS"
    assert fmt_delta(9.5) == "+9,5%"
    assert fmt_delta(-3.4, "wow") == "-3,4% SEM"
    assert fmt_delta(0, "dod") == "+0% HOJE"


def test_fmt_count():
    assert fmt_count(150) == "150"
    assert fmt_count(9999) == "9999"
    assert fmt_count(12000) == "12K"
    assert fmt_count(1250000) == "1M"


def test_fmt_rel():
    now = 1_000_000
    assert fmt_rel(now, now) == "AGORA"
    assert fmt_rel(now - 300, now) == "5MIN"
    assert fmt_rel(now - 7200, now) == "2H"
    assert fmt_rel(now - 2 * 86400, now) == "2D"
    assert fmt_rel(now + 1200, now) == "EM 20MIN"


def test_width_class():
    assert width_class("890") == "S"
    assert width_class("3,9K") == "M"
    assert width_class("SOLARIUM") == "L"
    assert width_class("SOLARIUM LTDA") == "XL"


def test_dicts():
    assert GLYPHS["payment_brl"] == "R$" and bc_safe(GLYPHS["payment_brl"])
    assert LABELS["mrr"] == "MRR"


if __name__ == "__main__":
    for name, fn in sorted(list(globals().items())):
        if name.startswith("test_") and callable(fn):
            fn()
            print(f"✓ {name}")
    print("ALL FORMATTER TESTS PASS")


def test_compact_brl_on_panel_and_site():
    for cents, text in [(7630123, "76.3K"), (234500, "2.34K"), (234000, "2.34K"),
                        (100000, "1K"), (-999999, "-9.99K"), (9999999, "99.9K"),
                        (10000000, "100K"), (20570, "206"), (123456789, "1.23M")]:
        assert fmt_money(cents, slot="digest") == text
        assert fmt_money(cents, slot="web") == "R$ " + text
