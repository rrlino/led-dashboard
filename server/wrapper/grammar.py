"""Gramática de apresentação — evento → beats (spec §2.2/§4.5).

Compila um evento em uma lista de beats para o engine tocar em sequência.
Cadeia de fallback por caps: sem o modo nativo `announcement`, o anúncio vira
zoom(hero) 1.5s → kpi_clock(kicker, hero, context) — aceita o gap USB entre
beats. Phase 2 troca o fallback pelo modo nativo sem tocar aqui (caps).
"""

import time

import re

from led.formatter import (
    PALETTE, LABELS, GLYPHS, METRIC_NOUN, fmt_money, fmt_name, fmt_delta, fmt_count,
    fmt_rel, fmt_hhmm, width_class, short_reason, cut10,
)

HERALD_MS = 1800
RELEASE_MS = 1000
ODOMETER_MS = 1500


def _rgb(name):
    return list(PALETTE.get(name, PALETTE["green"]))


def _beat_kpi_clock(label, value, amount, color, brightness, dwell_ms):
    return {"kind": "kpi_clock", "label": label, "value": value, "amount": amount,
            "rgb": _rgb(color), "brightness": brightness, "duration_ms": dwell_ms}


def _beat_fx(effect, text, rgb, brightness, duration_ms):
    return {"kind": "text_fx", "effect": effect, "text": text, "rgb": rgb,
            "brightness": brightness, "duration_ms": duration_ms}


_FILLER = re.compile(r"\b(call|ligar|liga[cç][aã]o|reuni[aã]o|com|o|a|os|as|pra|pro|para|de|do|da)\b",
                     re.IGNORECASE)


def _reminder_ctx(text):
    """'Call com o Mundo' → 'MUNDO' (v2: 'CALL COM O')."""
    core = " ".join(_FILLER.sub(" ", text or "").split()) or (text or "")
    return cut10(core.upper())


def _short_k(units_or_minor, money=True):
    """Quanto falta, sem decimal quando ≥10K ("FALTA 51K" cabe em 10)."""
    v = units_or_minor // 100 if money else units_or_minor
    if v >= 10000:
        return f"{v // 1000}K"
    return fmt_money(units_or_minor, "BRL", "hero") if money else fmt_count(v)


def _count_ctx(n_pay, n_cli=0, n_ref=0):
    """'6 PG 1 CLI' — sem '·' (a font6 desenha o ponto médio em branco)."""
    if n_pay and not n_cli and not n_ref:
        return f"{n_pay} PAGTO" + ("S" if n_pay > 1 else "")
    bits = [f"{n_pay} PG"] if n_pay else []
    if n_cli:
        bits.append(f"{n_cli} CLI")
    if n_ref:
        bits.append(f"{n_ref} EST")
    return " ".join(bits)[:10]


def compile_announcement(ev, store, caps=None, night=False, brightness=70, merged_n=1):
    """P0-excluído (alert:critical usa compile_alarm). Retorna (beats, meta).

    Regra do herói (revisão 15/10): responde "o que aconteceu AGORA". O total
    do dia vive no slide HOJE da roda — repetir aqui fazia "PAGO 633" se ler
    "pagaram 633"."""
    caps = caps or []
    t = ev.type
    p = ev.payload
    hold = 5000
    beats = []
    glyph = None
    steps_from = None  # odômetro conta até o herói (valor do pagamento)

    if t == "payment":
        amt = p["amount_minor"]
        amount = fmt_money(amt, p.get("currency", "BRL"), "digest")
        hero = "+" + amount if len(amount) < 10 else amount
        who = fmt_name(p.get("customer") or "", "ctx10")
        context = _count_ctx(merged_n) if merged_n > 1 else (who or "PAGTO")
        yesterday = p.get("_day") and p["_day"] != store.state["day"]
        kicker, color = ("ONTEM" if yesterday else "PAGO"), "green"
        steps_from = amt
    elif t == "customer":
        # nome inteiro no contexto; herói "+1" (abreviar p/ 5 letras virava
        # "SOLAR." com as duas fontes misturadas). Plano sai do painel.
        # glifo "+1" na abertura; herói = total de ativos agora (quando o
        # poller já mandou), senão "+1"
        slot = store.state.get("kpi_slots", {}).get("active_customers", {})
        ativos = None if kpi_stale(slot, time.time(), store.digest_cfg()["max_age_h"]) else slot.get("value")
        hero = fmt_count(ativos) if isinstance(ativos, (int, float)) and not isinstance(ativos, bool) else "+1"
        context = fmt_name(p["name"], "ctx10") or "CLIENTE"
        kicker, color, hold = "CLIENTE", "blue", 5000
    elif t == "refund":
        hero = fmt_money(-abs(p["amount_minor"]), "BRL", "digest")
        context = fmt_name(p.get("customer") or "", "ctx10") or cut10((p.get("reason") or "").upper())
        kicker, color, hold = "ESTORNO", "orange", 4000
    elif t == "milestone":
        # META de uma métrica: glifo = degrau ("50%"), herói = valor do degrau,
        # contexto = quanto falta. ("K MARCO 50K META 50%" dizia 2× o mesmo.)
        level, goal = p.get("level"), p.get("goal")
        money = p.get("money", True)
        val = int(p.get("value") or 0)
        hero = (fmt_money(val, "BRL", "hero") if money else fmt_count(val)) if val else p["label"][:5]
        if level and goal:
            glyph = "100" if level >= 10 else f"{level * 10}%"
            left = goal - val
            context = "BATIDA" if left <= 0 else f"FALTA {_short_k(left, money)}"
            kicker = "META!" if level >= 10 else "META"
        else:
            context, kicker = p["label"][:10], "MARCO"
        color, hold = "green", 7200
    elif t == "alert":  # warn — veredito curto no herói, sistema no título
        reason = short_reason(p.get("headline", ""))
        hero = reason.split()[0][:6] if reason else "AVISO"
        rest = reason[len(hero):].strip() or cut10((p.get("headline") or "").upper())
        context = rest if rest and rest != hero else ""
        kicker, color, hold = (p.get("system") or "AVISO")[:10], "orange", 4000
        glyph = GLYPHS["alert"]
    elif t == "resolved":
        hero = fmt_duration(max(60, p.get("duration_s", 0)))
        context = "RESOLVIDO"
        kicker, color, hold = (p.get("system") or "OK")[:10], "green", 4000
    elif t in ("summary", "catchup"):
        # consolidação (noite/silêncio/fila) e volta de queda: UM cartão
        if t == "catchup":
            p = {"kicker": "OFFLINE", "amount_minor": store.state["received_minor"],
                 "payments": store.state["payments"], "customers": store.state["customers"]}
        money, n_pay, n_cli = p.get("amount_minor", 0), p.get("payments", 0), p.get("customers", 0)
        if n_pay:
            hero = fmt_money(money, "BRL", "digest")
            context = _count_ctx(n_pay, n_cli, p.get("refunds", 0))
        else:
            hero = f"+{n_cli}"
            context = "CLIENTES" if n_cli > 1 else (fmt_name(p.get("customer") or "", "ctx10") or "CLIENTE")
        kicker = p.get("kicker", "RESUMO")
        color, hold = ("green" if n_pay else "blue"), 5000
    elif t == "reminder":
        hero = fmt_hhmm(p["when"])
        context = _reminder_ctx(p["text"])
        kindlabel = {"call": "LIGAR", "meeting": "REUNIÃO", "flight": "VOO",
                     "meds": "REMÉDIO", "custom": "AGENDA"}[p["kind"]]
        kicker, color, hold = kindlabel, "purple", 6000
        glyph = "!"   # abertura nunca fica preta
    elif t == "morning":
        hero = fmt_money(store.state["received_minor"], "BRL", "digest")
        context = _count_ctx(store.state["payments"], store.state["customers"])
        kicker, color = "HOJE", "green"
    else:  # flash — manual, soft
        txt = str(p.get("text", ""))
        return ([_beat_fx("word_by_word" if len(txt.split()) > 1 else "zoom",
                          txt, _rgb("warm"), brightness, 6000)], {})

    total_ms = HERALD_MS + ODOMETER_MS + hold + RELEASE_MS

    if "announcement" in caps:
        steps = []
        if steps_from:
            # odômetro sobe até o valor do pagamento (+35 → +70 → +105 → +140)
            steps = ["+" + fmt_money(steps_from * (i + 1) // 4, "BRL", "digest") for i in range(3)] + [hero]
        cr_, cg_, cb_ = _rgb(color)
        if glyph is None:
            glyph_key = {"payment": "payment_brl", "catchup": "payment_brl",
                         "summary": "payment_brl" if p.get("payments") else "customer"}.get(t, t)
            glyph = GLYPHS.get(glyph_key, "")
        cfg = {
            "tag": kicker, "glyph": glyph,
            "hero": hero, "steps": steps,
            "steps_ms": [250, 180, 150, 920] if steps else [],
            "context": context[:24], "words": "",
            "r": cr_, "g": cg_, "b": cb_,
            "bar_pct": _bar_pct(store) if t == "payment" else -1,
            "strobe": 0 if (color in ("purple", "orange") or night
                            or t in ("resolved", "summary", "catchup")) else 1,
            "hold_ms": hold, "sparkle": 1 if t == "milestone" else 0,
        }
        st = store.digest_cfg()["style"]
        herald = p.get("_herald") or st.get("payment_herald", "jackpot")
        if t == "payment" and herald != "classic":
            # abertura especial do pagamento (jackpot por padrão; trocável no Estúdio)
            cfg["herald"] = herald
        if st.get("celebrate", True) and t in ("payment", "customer", "summary", "milestone") \
                and p.get("kicker") != "OFFLINE":
            # comemoração: brilhos na cor do anúncio atrás de tudo (v3.1)
            cfg["bg"] = {"mode": "sparkle", "r": cr_, "g": cg_, "b": cb_, "dim": 45, "speed": 100}
        beats = [{"kind": "announcement", "cfg": cfg, "duration_ms": total_ms}]
    else:
        # Fallback (Phase 1): zoom do hero → kpi_clock pelo restante.
        beats = [
            _beat_fx("zoom", hero, _rgb(color), brightness, HERALD_MS),
            _beat_kpi_clock(kicker, hero, context, color, brightness,
                            ODOMETER_MS + hold + RELEASE_MS),
        ]
    return beats, {"type": t, "color": color}


def alarm_lines(p):
    """Linha 1 = QUAL sistema; linha 2 = o veredito curto, parado e legível
    nos 8 s ("ERRO 5XX"). O detalhe longo vai para a web — rolar 32
    chars a 20 px/s não cabia no latch (revisão 15/10)."""
    system = (p.get("system") or "ALERTA").upper()[:10]
    reason = short_reason(p.get("headline") or p.get("detail") or "")
    return system, reason or system


def compile_alarm(ev, night=False, brightness=70):
    """alert:critical — strobe 4s + latch 8s. Night: sem strobe, b45."""
    p = ev.payload
    line1, line2 = alarm_lines(p)
    b = 45 if night else brightness
    strobe_ms = 0 if night else 4000
    latch_ms = 8000
    if "alarm" in (ev.payload.get("_caps") or []):
        return [{"kind": "alarm", "line1": line1, "line2": line2[:24],
                 "strobe_ms": strobe_ms, "latch_ms": latch_ms, "brightness": b,
                 "duration_ms": strobe_ms + latch_ms}]
    return [
        _beat_fx("flash", line1 or "ALERTA", _rgb("red"), b, strobe_ms or 4000),
        _beat_kpi_clock(p.get("system", "ALERTA"), line1, line2[:20],
                        "red", b, latch_ms),
    ]


def _bar_pct(store):
    goal = store.state.get("goal_minor")
    if not goal:
        return -1
    return min(100, int(store.state["received_minor"] * 100 // goal))


def fmt_duration(seconds):
    """'0:07' / '3:25' (H:MM) — BC-safe; >99h vira '99:59'."""
    m = max(0, int(seconds)) // 60
    h, m = divmod(m, 60)
    return f"{min(h, 99)}:{m:02d}" if h < 100 else "99:59"


def kpi_stale(slot, now, max_age_h):
    # O poller renova esses três indicadores a cada 2 min. Não manter
    # números na tela por horas se a consulta do sensor parar.
    ttl = max_age_h * 3600
    if slot.get("source") == "poller":
        ttl = min(ttl, 600)
    return now - slot.get("ts", 0) > ttl


def kpi_display(slot):
    unit = slot.get("unit", "count")
    val = slot.get("value", 0)
    # valor textual (ex: "PANEL OK") entra como texto — nunca quebra o digest
    if isinstance(val, str):
        return val[:7]
    if unit == "currency":
        return fmt_money(int(val), "BRL", "digest")
    if unit == "pct":
        return f"{val:.0f}%"
    return fmt_count(val)


def digest_slots(store, now=None, scene=None):
    """Slots do repouso na ORDEM da cena (Estúdio). Incidentes abertos entram
    sempre primeiro; lembrete próximo entra no fim. `scene` = rascunho do
    Estúdio (preview) — None usa a cena salva.

    v2 pegava os 3 PRIMEIROS kpi_slots por ordem de inserção — em prod o
    painel mostrava "PANEL OK" e um GA de 3 dias atrás no lugar de ATIVOS."""
    now = now if now is not None else time.time()
    s = store.state if store is not None else {}
    sc = scene or store.digest_cfg()
    slots = []

    def on_wall(i):
        # info (alarme de negócio, dev) fica só na web; aviso silenciado sai
        # da parede ("já sei"); crítico silenciado segue âmbar como lembrete
        if i["severity"] == "info":
            return False
        return not (i["severity"] == "warn" and i.get("acked_at"))

    incidents = store.active_incidents().values() if store is not None else ()
    for inc in sorted((i for i in incidents if on_wall(i)),
                      key=lambda i: (i.get("acked_at") is not None,
                                     i["severity"] != "critical", -i["opened_at"]))[:2]:
        hot = inc["severity"] == "critical" and not inc.get("acked_at")
        slots.append({
            "label": (inc.get("system") or "ALERTA")[:10],
            "hero": fmt_duration(max(60, now - inc["opened_at"])),   # nunca "0:00"
            "context": short_reason(inc.get("headline") or "") or "ABERTO",
            "rgb": _rgb("red" if hot else "orange"),
            "incident": True,
            "bg": None,  # incidente nunca divide a tela com efeito
            "id": f"inc:{inc['ref']}",
            "icon": "alert",
        })

    for sl in sc["slides"]:
        kind = sl["kind"]
        item = None
        if kind == "clock":
            item = {"clock": 1}
        elif kind == "today":
            if s["payments"] or s["customers"]:
                item = {"label": "HOJE",
                        "hero": fmt_money(s["received_minor"], "BRL", "digest"),
                        "context": _count_ctx(s["payments"], s["customers"]),
                        "rgb": _rgb("green")}
        elif kind == "metric":
            m = sl["metric"]
            slot = s["kpi_slots"].get(m)
            if slot and not kpi_stale(slot, now, sc["max_age_h"]):
                delta = slot.get("delta_pct")
                ctx = fmt_delta(delta, slot.get("delta_window")) or METRIC_NOUN.get(m, "")
                item = {"label": LABELS.get(m, m.upper()[:10]),
                        "hero": kpi_display(slot), "context": ctx[:10], "rgb": _rgb("green")}
                if delta:
                    # delta colorido: verde subiu, laranja caiu (vermelho é só incidente)
                    item["ctx_rgb"] = [0, 200, 70] if delta > 0 else list(PALETTE["orange"])
                hist = slot.get("hist") or []
                goal = sl.get("goal")
                val = slot.get("value")
                if goal and isinstance(val, (int, float)):
                    # meta: barra + "48%/100K" (a variação sai do contexto)
                    # meta: a barra já mostra o %; o texto diz quanto FALTA
                    pct = int(val * 100 // goal)
                    money = slot.get("unit") == "currency"
                    left = goal - val
                    item["context"] = "META OK" if left <= 0 else f"FALTA {_short_k(int(left), money)}"
                    item.pop("ctx_rgb", None)
                    item["bar_pct"] = min(100, pct)
                elif sl.get("spark") and len(hist) >= 2:
                    item["spark"] = hist[-28:]
        elif kind == "text":
            item = {"label": sl.get("label", ""), "hero": sl["text"],
                    "context": sl.get("context", ""), "rgb": _rgb("warm")}
        if item is None:
            continue  # métrica velha / HOJE zerado somem do repouso
        if sl.get("color") and "clock" not in item:
            item["rgb"] = list(sl["color"])
        if "clock" not in item:
            from .scene import default_icon
            icon = sl.get("icon") or default_icon(sl)
            if icon and icon != "none":
                item["icon"] = icon
        if "bg" in sl:
            item["bg"] = sl["bg"]
        if sl.get("ms"):
            item["ms"] = sl["ms"]
        item["id"] = sl.get("id")  # Estúdio mapeia card ↔ slot (slides podem sumir)
        slots.append(item)

    rem = store.get_next_reminder() if store is not None else None
    if rem and rem["when"] > now - 300:
        slots.append({
            "label": "AGENDA",
            "hero": fmt_hhmm(rem["when"]),
            "context": _reminder_ctx(rem["text"]),
            "rgb": _rgb("purple"),
        })
    if not [x for x in slots if "clock" not in x] and not any("clock" in x for x in slots):
        slots.append({"label": "PAINEL", "hero": fmt_hhmm(now), "context": "ok",
                      "rgb": _rgb("warm")})
    return slots


def digest_cfg(store, scene=None, now=None):
    """cfg do digest nativo (o que o Pico recebe) — slots + camada + transição."""
    sc = scene or store.digest_cfg()
    st = sc["style"]
    slots = []
    for x in digest_slots(store, now, sc):
        if "clock" in x:
            item = {"clock": 1}
        else:
            r, g, b = x.get("rgb", [0, 255, 70])
            item = {"label": x["label"], "hero": x["hero"], "context": x["context"],
                    "r": r, "g": g, "b": b, "bar_pct": x.get("bar_pct", -1)}
            if x.get("ctx_rgb"):
                item["cr"], item["cg"], item["cb"] = x["ctx_rgb"]
            if x.get("spark"):
                item["spark"] = x["spark"]
            if x.get("icon"):
                item["icon"] = x["icon"]
            if x.get("incident"):
                item["incident"] = 1
        if "bg" in x:
            item["bg"] = x["bg"]
        if x.get("ms"):
            item["ms"] = x["ms"]
        if x.get("id"):
            item["id"] = x["id"]
        slots.append(item)
    return {"slots": slots, "bg": st.get("bg"), "transition": st["transition"],
            "trans_ms": st["trans_ms"], "slot_ms": st["slot_ms"],
            "outline": 1 if st.get("outline", True) else 0}


def compile_echo(inc, brightness, caps=None):
    """Eco de incidente crítico aberto (decay até ack): 2 páginas paradas
    alternando ("ERRO 5XX" | "HÁ 2 MIN") — firmware v3.5 pagina por '|'."""
    mins = max(1, int((time.time() - inc.get("opened_at", time.time())) // 60))
    ago = f"HÁ {mins} MIN" if mins < 60 else f"HÁ {mins // 60}H{mins % 60:02d}"
    system = (inc.get("system") or "ALERTA").upper()[:10]
    reason = short_reason(inc.get("headline") or "") or "ABERTO"
    if "alarm" in (caps or ()):
        return [{"kind": "alarm", "line1": system, "line2": f"{reason}|{ago}",
                 "strobe_ms": 0, "latch_ms": 5000, "brightness": brightness,
                 "duration_ms": 5000}]
    return [
        _beat_fx("flash", system, _rgb("red"), brightness, 800),
        _beat_kpi_clock(system, ago, reason, "red", brightness, 4000),
    ]
