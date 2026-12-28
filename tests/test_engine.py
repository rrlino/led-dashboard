"""Engine v3 — fluxo de alarmes, fila, latência e repouso, com relógio falso.

Roda fora do Pi (sem hardware): `python -m pytest tests/`.
Cada teste reproduz um defeito visto em produção (out/2026) ou uma garantia
nova do fluxo de alarmes.
"""

import time

import pytest

from server.wrapper import hooks
from server.wrapper.contract import Event, validate
from server.wrapper.engine import Engine
from server.wrapper.store import WrapperStore

NEVER_NIGHT = (24, 0)   # h >= 24 nunca; h < 0 nunca
ALWAYS_NIGHT = (0, 24)


class FakeDisplay:
    """Grava o que o engine mandaria ao Pico."""

    def __init__(self):
        self.caps = {"alarm", "announcement", "digest"}
        self.calls = []
        self._anim_mode = None
        self.last_error = None

    @property
    def is_animating(self):
        return self._anim_mode is not None

    def _rec(self, kind, **kw):
        self.calls.append((kind, kw))
        self._anim_mode = kind

    def start_alarm(self, **kw): self._rec("alarm", **kw)
    def start_announcement(self, cfg): self._rec("announcement", cfg=cfg)
    def start_digest(self, cfg): self._rec("digest", cfg=cfg)
    def update_digest(self, cfg): self.calls.append(("digest_soft", {"cfg": cfg}))
    def start_kpi_clock(self, **kw): self._rec("kpi_clock", **kw)
    def start_text_fx(self, **kw): self._rec("text_fx", **kw)
    def start_animation(self, *a, **kw): self._rec("mode")
    def stop_animation(self): self._anim_mode = None
    def clear(self): pass

    def kinds(self):
        return [k for k, _ in self.calls]

    def last(self, kind):
        for k, kw in reversed(self.calls):
            if k == kind:
                return kw
        return None


class Clock:
    def __init__(self, t):
        self.t = t

    def __call__(self):
        return self.t


@pytest.fixture
def rig(tmp_path, monkeypatch):
    clock = Clock(time.mktime((2026, 10, 15, 14, 0, 0, 0, 0, -1)))
    monkeypatch.setattr(time, "time", clock)
    disp = FakeDisplay()
    store = WrapperStore(str(tmp_path / "events.json"))
    eng = Engine(disp, store, cfg={"night": NEVER_NIGHT})

    def run(seconds, step=0.1):
        end = clock.t + seconds
        while clock.t < end:
            clock.t = round(clock.t + step, 3)
            eng._step(clock.t)

    return eng, disp, store, clock, run


def alert(sev="critical", system="SERVER", headline="checkout 5xx", ref="cw:server", **extra):
    p = {"severity": sev, "system": system, "headline": headline, "ref": ref}
    p.update(extra)
    return validate({"type": "alert", "source": "lambda", "payload": p})


def payment(cents, who="Transportadora Solarium LTDA", ago=0, key=None):
    return validate({"type": "payment", "source": "poller", "occurred_at": time.time() - ago,
                     "idempotency_key": key, "payload": {"amount_minor": cents, "customer": who}})


# ── alarmes ───────────────────────────────────────────────

def test_alarm_shows_system_on_line1_not_truncated_headline(rig):
    eng, disp, store, clock, run = rig
    eng.submit(alert(detail="5xx > 5% em 5 min"))
    run(0.2)
    a = disp.last("alarm")
    assert a["line1"] == "SERVER"                      # v2: "CHECKOUT 5"
    assert a["line2"] == "ERRO 5XX"                    # veredito curto, parado


def test_refire_same_ref_refreshes_without_restrobe(rig):
    eng, disp, store, clock, run = rig
    eng.submit(alert())
    run(13)
    n_alarms = disp.kinds().count("alarm")
    r = eng.submit(alert())                            # monitor re-dispara a cada ciclo
    run(13)
    assert r["plan"] == "refresh"
    assert disp.kinds().count("alarm") == n_alarms     # sem novo strobe
    assert store.active_incidents()["cw:server"]["count"] == 2


def test_escalation_warn_to_critical_restrobes(rig):
    eng, disp, store, clock, run = rig
    eng.submit(alert(sev="warn"))
    run(15)
    assert "alarm" not in disp.kinds()
    r = eng.submit(alert(sev="critical"))
    run(0.2)
    assert r["incident"] == "escalated"
    assert disp.last("alarm")["line1"] == "SERVER"


def test_second_critical_during_strobe_waits_in_alarm_queue_not_pending(rig):
    eng, disp, store, clock, run = rig
    eng.submit(alert(sev="warn", system="API", ref="api:lat", headline="latencia"))
    eng.submit(alert())
    run(0.5)
    eng.submit(alert(system="ROUTER", ref="cw:router", headline="db down"))
    run(0.5)
    # v2: o 2º crítico ia para a pending e fundia com o warn (type "alert")
    assert all(p["type"] != "alert" or p.get("severity") != "critical" for p in store.pending())
    run(15)
    lines = [kw["line1"] for k, kw in disp.calls if k == "alarm"]
    assert lines[:2] == ["SERVER", "ROUTER"]


def test_different_alerts_do_not_merge_in_pending(rig):
    eng, disp, store, clock, run = rig
    eng.set_quiet(30)                                  # segura P1 na pending
    eng.submit(alert(sev="warn", system="API", ref="api:lat", headline="latencia"))
    eng.submit(alert(sev="warn", system="SERVER", ref="fis:fila", headline="fila parada"))
    run(0.2)
    heads = sorted(p["headline"] for p in store.pending())
    assert heads == ["fila parada", "latencia"]


def test_open_incident_pins_red_slot_in_digest_and_ack_turns_it_amber(rig):
    eng, disp, store, clock, run = rig
    eng.submit(alert())
    run(14)
    cfg = disp.last("digest")["cfg"]
    slot = cfg["slots"][0]                             # incidente vem antes de tudo
    assert slot["label"] == "SERVER" and (slot["r"], slot["g"]) == (255, 40)
    assert cfg["badge_red"] == 1
    eng.ack("cw:server")
    run(1)
    cfg = (disp.last("digest_soft") or disp.last("digest"))["cfg"]
    slot = cfg["slots"][0]
    assert (slot["r"], slot["g"], slot["b"]) == (255, 150, 30)   # âmbar
    assert cfg["badge_red"] == 0


def test_echo_decays_and_stops_after_ack(rig):
    eng, disp, store, clock, run = rig
    eng.submit(alert())
    run(13)
    base = len([c for c in disp.calls if c[0] == "alarm"])
    run(2 * 60 + 35)                                   # eco nº1 em t+2min
    echoes = [kw for k, kw in disp.calls if k == "alarm"][base:]
    assert len(echoes) == 1 and echoes[0]["strobe_ms"] == 0
    assert echoes[0]["line2"] == "ERRO 5XX|HÁ 2 MIN"   # 2 páginas paradas
    eng.ack("cw:server")
    run(20 * 60)
    assert len([c for c in disp.calls if c[0] == "alarm"]) == base + 1


def test_resolve_shows_green_card_with_duration_and_clears_digest(rig):
    eng, disp, store, clock, run = rig
    eng.submit(alert())
    run(12 * 60)
    eng.submit(alert(resolved=True))
    run(0.3)
    cfg = disp.last("announcement")["cfg"]
    assert cfg["tag"] == "SERVER" and cfg["hero"] == "0:12" and cfg["context"] == "RESOLVIDO"
    assert (cfg["r"], cfg["g"]) == (0, 255)
    run(12)
    labels = [s.get("label") for s in disp.last("digest")["cfg"]["slots"]]
    assert "SERVER" not in labels


def test_quiet_mode_holds_payments_but_not_alarms(rig):
    eng, disp, store, clock, run = rig
    eng.set_quiet(60)
    eng.submit(payment(14000))
    eng.submit(alert())
    run(1)
    assert "alarm" in disp.kinds()
    assert "announcement" not in disp.kinds()
    assert store.pending()[0]["type"] == "payment"


# ── fila / noite / latência ───────────────────────────────

def test_night_queue_becomes_one_summary_card_in_the_morning(rig):
    eng, disp, store, clock, run = rig
    eng.cfg["night"] = ALWAYS_NIGHT
    eng.submit(payment(12000, "Alicia Demo"))
    run(60)
    eng.submit(payment(39000, "Horizonte Azul"))
    eng.submit(validate({"type": "customer", "source": "poller", "payload": {"name": "Transp. Lua"}}))
    run(60)
    assert "announcement" not in disp.kinds()
    eng.cfg["night"] = NEVER_NIGHT                     # amanheceu
    run(1)
    cfg = disp.last("announcement")["cfg"]
    assert cfg["tag"] in ("NOITE", "RESUMO")
    assert cfg["hero"] == "510" and cfg["context"] == "2 PG 1 CLI"   # sem '·' (sai em branco)
    assert store.pending() == []
    shown = [e for e in store.history(10) if e["type"] in ("payment", "customer")]
    assert all(e["latency_s"] is not None for e in shown)


def test_yesterdays_payment_is_not_shown_as_zero(rig):
    eng, disp, store, clock, run = rig
    eng.set_quiet(60)
    eng.submit(payment(12000, "Alicia Demo"))
    run(0.2)
    store.state["pending"][0]["day"] = "2026-10-14"    # segurado desde ontem
    store.state["received_minor"] = 0                  # dia virou
    eng.set_quiet(0)
    run(1)
    cfg = disp.last("announcement")["cfg"]
    assert cfg["hero"] == "+120" and cfg["tag"] == "ONTEM"   # v2: "PAGO" / "0"
    assert cfg["context"] == "ALICIA"


def test_burst_context_is_the_batch_sum(rig):
    eng, disp, store, clock, run = rig
    eng.submit(payment(24500, key="a"))
    eng.submit(payment(12000, key="b"))
    run(6)
    cfg = disp.last("announcement")["cfg"]
    assert cfg["hero"] == "+365" and cfg["context"] == "2 PAGTOS"   # v2: "PAGO 633"/"+245 ×2"
    assert cfg["steps"][-1] == "+365"


def test_latency_is_occurred_to_shown(rig):
    eng, disp, store, clock, run = rig
    eng.submit(payment(14000, ago=150))                # poller viu 2,5 min depois
    run(6)
    e = store.history(1)[0]
    assert 150 <= e["latency_s"] <= 157


def test_unchanged_kpi_never_floods_history(rig):
    eng, disp, store, clock, run = rig
    for _ in range(50):
        eng.submit(validate({"type": "kpi", "source": "poller",
                             "payload": {"metric": "mrr", "value": 4820000, "unit": "currency"}}))
    eng.submit(payment(14000))
    assert [e["type"] for e in store.history(50)] == ["payment"]
    assert len(store.history(50, kind="kpi")) == 1


def test_digest_uses_curated_fresh_metrics_only(rig):
    eng, disp, store, clock, run = rig
    store.update_kpi_slot("status", "PANEL OK")
    store.update_kpi_slot("ga_users_h", 173)
    store.update_kpi_slot("mrr", 4820000, unit="currency")
    store.update_kpi_slot("active_customers", 200)
    store.state["kpi_slots"]["active_customers"]["ts"] -= 7 * 3600   # velho
    run(0.5)
    labels = [s.get("label") for s in disp.last("digest")["cfg"]["slots"]]
    assert labels == [None, "MRR"]                     # relógio + MRR; nada de PANEL OK/GA/velho


# ── dead-man ──────────────────────────────────────────────

def test_silent_producer_opens_incident_and_return_resolves_it(rig):
    eng, disp, store, clock, run = rig
    eng.heartbeat("poller", 15)
    run(4 * 60)
    inc = store.active_incidents().get("mudo:poller")
    assert inc and inc["severity"] == "warn" and inc["system"] == "POLLER"
    eng.heartbeat("poller", 15)
    run(0.5)
    assert "mudo:poller" not in store.active_incidents()


# ── espelho ───────────────────────────────────────────────

def test_now_reports_exactly_what_the_pico_got(rig):
    eng, disp, store, clock, run = rig
    eng.submit(alert())
    run(0.2)
    now = eng.now()
    assert now["state"] == "ALARM"
    assert now["beat"]["kind"] == "alarm"
    assert now["beat"]["params"]["line1"] == "SERVER"
    assert now["beat"]["started_at"] == pytest.approx(clock.t, abs=0.2)


# ── webhooks ──────────────────────────────────────────────

def test_sns_cloudwatch_alarm_and_ok():
    import json
    msg = {"AlarmName": "server-prod-5xx", "NewStateValue": "ALARM",
           "NewStateReason": "Threshold Crossed: 1 datapoint", "AlarmDescription": "API 5xx"}
    body = {"Type": "Notification", "Message": json.dumps(msg)}
    env = hooks.from_sns(body)[0]
    ev = validate(env)
    assert ev.payload["system"] == "SERVER" and ev.payload["severity"] == "critical"
    assert ev.payload["ref"] == "cw:server-prod-5xx" and not ev.payload.get("resolved")
    msg["NewStateValue"] = "OK"
    env = hooks.from_sns({"Type": "Notification", "Message": json.dumps(msg)})[0]
    assert validate(env).payload["resolved"] is True
    msg["NewStateValue"] = "INSUFFICIENT_DATA"
    assert hooks.from_sns({"Type": "Notification", "Message": json.dumps(msg)}) == []


def test_sns_confirm_only_trusts_aws():
    ok = {"SubscribeURL": "https://sns.sa-east-1.amazonaws.com/?Action=ConfirmSubscription&T=x"}
    bad = {"SubscribeURL": "https://evil.example.com/sns.sa-east-1.amazonaws.com/"}
    assert hooks.sns_confirm_url(ok)
    assert hooks.sns_confirm_url(bad) is None


def test_alertmanager_mapping():
    body = {"status": "firing", "alerts": [
        {"status": "firing", "fingerprint": "abc123",
         "labels": {"alertname": "PollerDown", "severity": "warning", "service": "poller"},
         "annotations": {"summary": "poller sem rodar"}},
    ]}
    ev = validate(hooks.from_alertmanager(body)[0])
    assert ev.payload["severity"] == "warn" and ev.payload["system"] == "POLLER"
    assert ev.source == "hook:alertmanager"


def test_generic_hook_resolved_status():
    ev = validate(hooks.from_generic({"system": "guarda", "title": "pagou sem conta",
                                      "id": "guarda:onb", "status": "resolved"})[0])
    assert ev.payload["resolved"] is True and ev.payload["system"] == "GUARDA"


# ── cena (Estúdio) ────────────────────────────────────────

from server.wrapper import scene as scene_mod  # noqa: E402


def test_scene_order_colors_layers_and_spark(rig):
    eng, disp, store, clock, run = rig
    for v in (4800000, 4810000, 4820000):
        store.update_kpi_slot("mrr", v, unit="currency")
    store.update_kpi_slot("mrr", 4820000, delta_pct=0.9, delta_window="mtd", unit="currency")
    sc = scene_mod.scene({
        "slides": [{"kind": "metric", "metric": "mrr", "spark": True, "color": [50, 150, 255]},
                   {"kind": "text", "label": "meta", "text": "100K", "context": "META"},
                   {"kind": "clock", "bg": {"mode": "stars"}}],
        "style": {"bg": {"mode": "matrix", "color": [0, 255, 70], "dim": 40},
                  "transition": "wipe", "trans_ms": 500, "slot_ms": 5000},
    }, store.digest_cfg())
    cfg = eng.preview_digest(sc)
    labels = [x.get("label") for x in cfg["slots"]]
    assert labels == ["MRR", "META", None]
    mrr = cfg["slots"][0]
    assert (mrr["r"], mrr["g"], mrr["b"]) == (50, 150, 255)
    assert mrr["spark"] == [4800000, 4810000, 4820000]
    assert (mrr["cr"], mrr["cg"]) == (0, 200)              # delta positivo = verde
    assert cfg["bg"]["mode"] == "matrix" and cfg["transition"] == "wipe"
    assert cfg["slots"][2]["bg"]["mode"] == "stars"
    assert store.digest_cfg()["style"]["bg"] is None       # preview não aplica


def test_scene_validation_rejects_panel_breaking_input():
    cur = {"slides": scene_mod.default_slides(), "style": dict(scene_mod.DEFAULT_STYLE), "max_age_h": 6}
    for bad, field in (({"slides": [{"kind": "text", "text": "TEXTO LONGO DEMAIS"}]}, "slides[0].text"),
                       ({"slides": [{"kind": "metric", "metric": "--value"}]}, "slides[0].metric"),
                       ({"style": {"transition": "spin"}}, "style.transition"),
                       ({"style": {"bg": {"mode": "lava"}}}, "style.bg.mode")):
        with pytest.raises(scene_mod.SceneError) as e:
            scene_mod.scene(bad, cur)
        assert e.value.field == field


def test_scene_show_pins_native_scene_then_returns(rig):
    eng, disp, store, clock, run = rig
    run(0.5)
    sc = scene_mod.scene({"slides": [{"kind": "text", "text": "OLA"}],
                          "style": {"bg": {"mode": "matrix"}}}, store.digest_cfg())
    eng.pin_scene(sc, 10)
    run(0.3)
    assert disp.last("digest")["cfg"]["slots"][0]["hero"] == "OLA"
    assert eng.now()["beat"]["params"]["bg"]["mode"] == "matrix"
    run(11)
    assert eng.state == "DIGEST"


def test_celebrate_puts_sparkle_behind_payment(rig):
    eng, disp, store, clock, run = rig
    eng.submit(payment(14000))
    run(6)
    assert disp.last("announcement")["cfg"]["bg"]["mode"] == "sparkle"


def test_slides_get_icons_automatically_and_can_override(rig):
    eng, disp, store, clock, run = rig
    store.update_kpi_slot("mrr", 4820000, unit="currency")
    store.update_kpi_slot("active_customers", 200)
    sc = scene_mod.scene({"slides": [
        {"kind": "metric", "metric": "mrr"},
        {"kind": "metric", "metric": "active_customers", "icon": "heart"},
        {"kind": "text", "text": "OLA", "icon": "none"}]}, store.digest_cfg())
    slots = eng.preview_digest(sc)["slots"]
    assert [x.get("icon") for x in slots] == ["chart", "heart", None]


def test_info_never_on_wall_and_acked_warn_leaves(rig):
    eng, disp, store, clock, run = rig
    eng.submit(alert(sev="info", system="ROUTER", ref="cw:churn", headline="churn-reversivel"))
    eng.submit(alert(sev="warn", system="WORKER", ref="job:blog", headline="blog falhou"))
    run(15)
    labels = [s.get("label") for s in disp.last("digest")["cfg"]["slots"]]
    assert "ROUTER" not in labels and "WORKER" in labels
    assert eng._badge_n() == 1
    eng.ack("job:blog")
    run(1)
    cfg = (disp.last("digest_soft") or disp.last("digest"))["cfg"]
    assert "WORKER" not in [s.get("label") for s in cfg["slots"]]
    assert "cw:churn" in store.active_incidents()      # segue visível na web


def test_mrr_goal_bar_and_milestone_once(rig):
    eng, disp, store, clock, run = rig
    store.set_scene(scene_mod.scene({"slides": [
        {"kind": "metric", "metric": "mrr", "goal": 10000000}]}, store.digest_cfg()))
    kpi = lambda v: eng.submit(validate({"type": "kpi", "source": "poller",
                                         "payload": {"metric": "mrr", "value": v, "unit": "currency"}}))
    kpi(4820000)                                     # 1ª vez: só anota o degrau (48%)
    run(1)
    mrr = [x for x in eng.preview_digest(None)["slots"] if x.get("label") == "MRR"][0]
    assert mrr["bar_pct"] == 48 and mrr["context"] == "FALTA 51K"     # cabe em 10
    assert "announcement" not in disp.kinds()
    kpi(5012000)                                     # cruzou 50%
    run(1)
    cfg = disp.last("announcement")["cfg"]
    assert (cfg["tag"], cfg["glyph"], cfg["hero"], cfg["context"]) == ("META", "50%", "50K", "FALTA 50K")
    assert cfg["bg"]["mode"] == "sparkle"
    n = disp.kinds().count("announcement")
    run(40); kpi(4990000); run(40); kpi(5050000); run(40)   # oscila em volta: não repete
    assert disp.kinds().count("announcement") == n


# ── agenda de cenas ───────────────────────────────────────

def _lt(y, mo, d, h, mi):
    return time.localtime(time.mktime((y, mo, d, h, mi, 0, 0, 0, -1)))


def test_schedule_matching_including_overnight():
    e = {"days": [4], "start": "22:00", "end": "07:00"}          # sexta à noite
    assert scene_mod.entry_matches(e, _lt(2026, 10, 16, 23, 0))   # sex 23:00
    assert scene_mod.entry_matches(e, _lt(2026, 10, 17, 6, 59))   # sáb 06:59
    assert not scene_mod.entry_matches(e, _lt(2026, 10, 17, 7, 0))
    assert not scene_mod.entry_matches(e, _lt(2026, 10, 15, 23, 0))  # qui
    whole = {"days": [5, 6], "start": "00:00", "end": "00:00"}      # fim de semana inteiro
    assert scene_mod.entry_matches(whole, _lt(2026, 10, 17, 3, 0))
    assert not scene_mod.entry_matches(whole, _lt(2026, 10, 16, 23, 59))
    day = {"days": [0, 1, 2, 3, 4], "start": "08:00", "end": "19:00"}
    assert scene_mod.entry_matches(day, _lt(2026, 10, 15, 8, 0))
    assert not scene_mod.entry_matches(day, _lt(2026, 10, 18, 10, 0))  # domingo


def test_active_scene_priority_incident_then_schedule_then_default(rig, monkeypatch):
    eng, disp, store, clock, run = rig
    cur = store.digest_cfg()
    store.save_library_scene("Noite", scene_mod.scene({"style": {"bg": {"mode": "stars"}}}, cur))
    store.save_library_scene("Limpo", scene_mod.scene({"style": {"bg": None}}, cur))
    store.set_schedule(scene_mod.schedule(
        [{"id": "n", "scene": "Noite", "days": list(range(7)), "start": "00:00", "end": "23:59"}],
        {"Noite", "Limpo"}), "Limpo")
    assert eng.active_scene()[0] == "Noite"
    run(1)
    assert disp.last("digest")["cfg"]["bg"]["mode"] == "stars"
    eng.submit(alert())                                # crítico → cena de incidente
    run(14)
    assert eng.active_scene()[:3:2] == ("Limpo", "incident")
    assert (disp.last("digest_soft") or disp.last("digest"))["cfg"]["bg"] is None
    eng.ack("cw:server")
    assert eng.active_scene()[0] == "Noite"


def test_schedule_rejects_unknown_scene():
    with pytest.raises(scene_mod.SceneError):
        scene_mod.schedule([{"scene": "Nada", "days": [0], "start": "08:00", "end": "09:00"}], set())


# ── relatório semanal ─────────────────────────────────────

def test_week_report_money_latency_incidents_mttr(rig, tmp_path):
    from server.wrapper import report
    eng, disp, store, clock, run = rig
    eng.submit(payment(14000, ago=30, key="p1")); run(6)
    run(40); eng.submit(payment(39000, ago=200, key="p2")); run(6)
    eng.submit(alert()); run(13)
    clock.t += 25 * 60
    eng.submit(alert(resolved=True)); run(5)
    r = report.build(store.state, store.path.parent, 7, now=clock.t)
    assert r["money"]["payments"] == 2 and r["money"]["received_minor"] == 53000
    assert r["latency"]["max_s"] >= 200 and r["latency"]["n"] >= 2
    assert r["incidents"]["opened"] == 1
    assert 25 * 60 <= r["incidents"]["mttr_s"] <= 26 * 60
    assert r["incidents"]["still_open"] == []


def test_kpi_rebase_reanchors_goal_without_celebrating(rig):
    """Changing a metric source must not trigger a new milestone."""
    eng, disp, store, clock, run = rig
    store.set_scene(scene_mod.scene({"slides": [
        {"kind": "metric", "metric": "mrr", "goal": 10000000}]}, store.digest_cfg()))
    kpi = lambda v, **kw: eng.submit(validate({"type": "kpi", "source": "poller",
        "payload": {"metric": "mrr", "value": v, "unit": "currency", **kw}}))
    kpi(4820000); run(1)                                 # base antiga: 48%
    kpi(5968010, rebase=True); run(40)                   # método novo: 59%
    assert "announcement" not in disp.kinds()
    assert store.state["milestones"]["mrr"]["level"] == 5
    kpi(6012000); run(1)                                 # crescimento REAL cruza 60%
    assert disp.last("announcement")["cfg"]["glyph"] == "60%"


def test_payment_uses_jackpot_by_default_and_studio_can_switch(rig):
    eng, disp, store, clock, run = rig
    eng.submit(payment(14000, key="j1")); run(6)
    assert disp.last("announcement")["cfg"]["herald"] == "jackpot"
    store.set_scene(scene_mod.scene({"style": {"payment_herald": "bag"}}, store.digest_cfg()))
    run(40); eng.submit(payment(9000, key="j2")); run(6)
    assert disp.last("announcement")["cfg"]["herald"] == "bag"
    store.set_scene(scene_mod.scene({"style": {"payment_herald": "classic"}}, store.digest_cfg()))
    run(40); eng.submit(payment(9000, key="j3")); run(6)
    assert "herald" not in disp.last("announcement")["cfg"]
    with pytest.raises(scene_mod.SceneError):
        scene_mod.scene({"style": {"payment_herald": "fogos"}}, store.digest_cfg())


def test_test_payment_is_display_only(rig):
    eng, disp, store, clock, run = rig
    before = (store.state["received_minor"], store.state["payments"], len(store.history(50)))
    eng.submit(Event("payment", "web", time.time(), None,
                     {"amount_minor": 14000, "customer": "Teste do Painel", "_herald": "coins"}), replay=True)
    run(6)
    assert disp.last("announcement")["cfg"]["herald"] == "coins"
    assert (store.state["received_minor"], store.state["payments"], len(store.history(50))) == before


def test_guest_shows_only_home_and_private_notice(rig, tmp_path, monkeypatch):
    from server.wrapper import guest
    _, disp, store, clock, _ = rig
    monkeypatch.setattr(guest, "NOTICE", tmp_path / "guest-notice.json")
    eng = Engine(disp, store, guest_mode=True)
    eng.submit(alert())
    eng.submit(payment(76543))
    eng._step(clock.t)
    slots = disp.last("digest")["cfg"]["slots"]
    assert [slot["id"] for slot in slots] == ["ceu", "casa", "sinal"]
    assert "ticker" not in disp.last("digest")["cfg"]
    assert store.state["received_minor"] == 76543
    assert "cw:server" in store.active_incidents()
    assert disp.kinds() == ["digest"]
    guest.send("Hora do cafe!")
    clock.t += 2
    eng._step(clock.t)
    assert disp.last("alarm")["line2"] == "HORA DO CAFE!"
    eng.submit(alert(ref="another"))
    clock.t += 2
    eng._step(clock.t)
    assert disp.kinds() == ["digest", "alarm"]
    clock.t += guest.NOTICE_SECONDS
    eng._step(clock.t)
    assert disp.kinds() == ["digest", "alarm", "digest"]
    assert disp.last("digest")["cfg"]["slots"] == slots


def test_guest_photos_and_notice_interrupt(rig, tmp_path, monkeypatch):
    from server.wrapper import guest
    _, disp, store, clock, _ = rig
    monkeypatch.setattr(guest, "NOTICE", tmp_path / "notice.json")
    frames = []
    def push_image(frame, hold=False):
        assert hold
        frames.append(frame)
        disp._anim_mode = "photo"
        return True
    monkeypatch.setattr(disp, "push_image", push_image, raising=False)
    eng = Engine(disp, store, guest_mode=True)
    eng._step(clock.t)
    digest = eng.now()["beat"]
    welcome = next(s for s in digest["params"]["slots"] if s["id"] == "casa")
    assert (welcome["label"], welcome["hero"]) == ("BEMVINDO", "MUNDO")
    chant = digest["params"]["slots"][2]
    assert (chant["label"], chant["hero"]) == ("HELLO", "PIXELS")
    seen = []
    for _ in range(len(guest.ALBUM) + 1):
        clock.t += digest["duration_ms"] / 1000 + 1
        eng._step(clock.t)
        crest = eng.now()["beat"]
        assert crest["params"]["file"] == guest.CREST
        clock.t += guest.PHOTO_MS / 1000 + 1
        eng._step(clock.t)
        photo = eng.now()["beat"]
        assert photo["kind"] == "image"
        assert frames[-1].size == (64, 64)
        seen.append(photo["params"]["file"])
        clock.t += 2
        eng._step(clock.t)
        assert eng.now()["beat"] == photo
        if len(seen) <= len(guest.ALBUM):
            clock.t += guest.PHOTO_MS / 1000
            eng._step(clock.t)
            assert eng.now()["beat"]["kind"] == "digest"
    assert guest.CREST not in seen
    assert set(seen[:-1]) == set(guest.ALBUM)
    assert seen[-2] != seen[-1]
    guest.send("Oi Mundo")
    clock.t += 1
    eng._step(clock.t)
    assert eng.now()["beat"]["params"]["line2"] == "OI MUNDO"


def test_money_and_freshness_match_on_wall_and_web(rig):
    eng, _, store, clock, _ = rig
    ev = validate({"type": "kpi", "source": "poller", "payload": {
        "metric": "mrr", "value": 1234567, "unit": "currency"}})
    eng.submit(ev)
    store.add_payment(234500)
    slots = {s.get("label"): s for s in eng.preview_digest(None)["slots"]}
    assert slots["MRR"]["hero"] == "12.3K"
    assert slots["HOJE"]["hero"] == "2.34K"
    assert eng._summarize_event(ev) == "mrr = R$ 12.3K"
    assert "R$ 206" in eng._summarize_event(payment(20570))
    clock.t += 601
    assert "MRR" not in [s.get("label") for s in eng.preview_digest(None)["slots"]]
    assert eng.ops()["digest"]["available"][0]["stale"]
    eng.submit(ev)
    assert not eng.ops()["digest"]["available"][0]["stale"]


def test_payment_rounds_only_for_display(rig):
    eng, disp, _, _, run = rig
    eng.submit(payment(20570))
    run(6)
    assert disp.last("announcement")["cfg"]["hero"] == "+206"
    assert eng.ops()["day"]["received_minor"] == 20570
