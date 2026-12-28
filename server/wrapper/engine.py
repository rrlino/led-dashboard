"""Engine — máquina de estados do wrapper (spec §3).

Estados: DIGEST · COLLECT · ANNOUNCE · ALARM · PIN. Thread própria, tick
100ms. P0 preempta tudo; P1 abre COLLECT (payment/refund) ou vai à pending;
P2 nunca interrompe. Budget 4 anúncios/10min + gap 30s. RELEASE → DIGEST
sempre (re-dispatch do idle — fix estrutural do "pop() None para sempre").

v3 (out/2026) — o fluxo de alarmes:
- crítico tem FILA PRÓPRIA (nunca passa pela pending, nunca funde, nunca cai);
- re-disparo do mesmo ref só refresca o incidente (contador ×N) — não
  re-estroba; escalar warn→critical re-estroba;
- incidente aberto fica FIXO no repouso (slot vermelho com o tempo aberto) e
  ecoa com decay [2,5,15,30,60]min e depois de hora em hora até ack/resolve;
  resolver mostra o cartão verde com a duração;
- produtor com intervalo declarado que some vira incidente (dead-man);
- fila da noite/silêncio vira UM cartão de resumo (antes: replay item a item
  com o hero errado — "PAGO 0" às 08:00 de 15/10);
- latência: cada evento leva o id do histórico até o momento em que o painel
  o mostra (occurred_at → shown_at);
- `now()` publica exatamente o que o Pico recebeu → espelho fiel na web.
"""

import logging
import queue as queue_mod
import threading
import time
from collections import deque

from led.config import WRAPPER
from led.formatter import fmt_money
from . import grammar, guest
from .contract import Event
from .dispatch import dispatch

logger = logging.getLogger("led.wrapper")

TICK_S = 0.1
DIGEST_SLOT_S = 20.0
DIGEST_MAX_SLOTS = 11         # 2 incidentes + até 8 slides + lembrete
PAYMENT_FAMILY = ("payment", "refund")
MONEY_CUSTOMER = ("payment", "refund", "customer")
HOUSEKEEP_S = 30.0


def _summarize_item(item):
    d = getattr(item, "data", {}) or {}
    return f"{getattr(item, 'item_type', '?')} {str(d)[:40]}"


class Engine:
    def __init__(self, display, store, cfg=None, guest_mode=False):
        self.display = display
        self.store = store
        self.cfg = dict(WRAPPER)
        self.cfg.update(cfg or {})
        self.guest_mode = guest_mode
        self._guest_check = 0
        self._guest_key = None
        self._guest_photos = guest.shuffled_photos()
        self.state = "GUEST" if guest_mode else "DIGEST"

        self._inbox = queue_mod.Queue()
        self._thread = None

        # playback corrente
        self._beats = []
        self._beat_idx = 0
        self._beat_until = 0.0
        self._beat_log_ids = []
        self._current = None          # {"type","phase"} p/ status
        self._alarm_queue = deque()   # P0 que chegou durante o strobe de outro P0

        # o que o Pico está desenhando agora (espelho da web)
        self._now = None

        # budget / gap
        self._announce_starts = deque()
        self._last_announce_start = 0.0

        # collect window
        self._collect_until = 0.0
        self._collect_batch = []      # eventos do lote (p/ contexto ×N)

        # pin (legado)
        self._pin = None              # {"item"/"slideshow", "loop_state", "expires", "sticky"}
        self._pin_machinery = {}      # callbacks registados pelo app.py
        self._qm = None               # QueueManager legado (ids + slideshow)

        # digest fallback
        self._digest_slot_i = 0
        self._digest_until = 0.0
        self._digest_started = False

        # agendamentos
        self._echo_next_check = 0.0
        self._housekeep_next = 0.0
        self._catchup_armed = False

        # watchdog
        self._last_error_seen = None

    # ── API pública (chamada das rotas Flask) ──────────────

    def start(self):
        self._thread = threading.Thread(target=self._run, name="wrapper-engine", daemon=True)
        self._thread.start()
        logger.info("Wrapper engine started")

    def submit(self, event, replay=False):
        """Rota /api/v1/event. replay=True → display-only (sem side effects
        nos agregados, sem nova entrada no histórico)."""
        if not replay and event.source != "wrapper":
            self.store.touch_source(event.source, event.type)
            self._source_alive(event.source)
        if self.store.check_and_add_dedupe(event.idempotency_key):
            return {"accepted": True, "deduped": True, "priority": event.priority,
                    "plan": "deduped", "badge_n": self._badge_n()}
        stale = (time.time() - event.occurred_at) > 600

        effect = None if replay else self._apply_side_effects(event)
        show = self._display_event(event, effect, replay)
        plan = self._plan_for(show, stale) if show is not None else (
            "refresh" if effect in ("refreshed",) else
            "noop" if event.type == "alert" else "digest")

        if self.guest_mode and show is not None:
            plan = "guest-hidden"
            show = None

        # KPI igual e "resolver" sem nada aberto não entram no histórico
        log_it = not replay and not (event.type == "kpi" and effect is False) and not (
            event.type == "alert" and event.payload.get("resolved") and effect is None)
        if log_it:
            p = event.payload
            eid = self.store.log_event(
                event.type, event.source, plan, self._summarize_event(event), p,
                occurred_at=event.occurred_at,
                severity=p.get("severity") if event.type == "alert" else None,
                ref=self._alert_ref(p) if event.type == "alert" else None)
            event.log_id = eid
            if show is not None:
                show.log_id = eid
        if show is not None:
            self._inbox.put((show, stale))
        return {"accepted": True, "deduped": False, "priority": event.priority,
                "plan": plan, "badge_n": self._badge_n(),
                **({"incident": effect} if isinstance(effect, str) else {})}

    def heartbeat(self, source, interval_s=None):
        """Produtor avisa que está vivo (e o intervalo esperado) sem evento."""
        self.store.touch_source(source, "heartbeat", interval_s=interval_s, count=False)
        self._source_alive(source)

    def ack(self, ref=None, all_alerts=False):
        """Silencia: para os ecos. O incidente segue visível (âmbar) até resolver."""
        refs = list(self.store.active_incidents()) if all_alerts else ([ref] if ref else [])
        n = sum(1 for r in refs if self.store.ack_incident(r))
        if n:
            self._digest_until = 0  # repouso troca vermelho → âmbar já
        return n

    def resolve(self, ref, source="web"):
        inc = self.store.resolve_incident(ref)
        if inc is None:
            return 0
        self._queue_resolved_card(inc, source)
        return 1

    def set_quiet(self, minutes):
        until = time.time() + minutes * 60 if minutes and minutes > 0 else None
        self.store.set_quiet_until(until)
        logger.info(f"quiet mode → {until}")
        return until

    def is_quiet(self):
        q = self.store.state.get("quiet_until")
        return bool(q and time.time() < q)

    @staticmethod
    def _alert_ref(p):
        return p.get("ref") or f"{(p.get('system') or 'SYS').lower()}:auto"

    @staticmethod
    def _summarize_event(event):
        from led.formatter import fmt_name, fmt_delta
        p = event.payload
        t = event.type
        try:
            if t == "payment":
                return f"+{fmt_money(p.get('amount_minor', 0), 'BRL', 'web')} · {fmt_name(p.get('customer', ''), 'marquee')}".strip(" ·")
            if t == "customer":
                s = fmt_name(p.get("name", ""), "marquee")
                return f"{s} · {p.get('plan', '')}".strip(" ·")
            if t == "refund":
                return f"-{fmt_money(p.get('amount_minor', 0), 'BRL', 'web')} · {p.get('customer', '')}".strip(" ·")
            if t == "alert":
                head = p.get("headline", "")
                tag = "resolvido" if p.get("resolved") else p.get("severity", "?")
                return f"[{tag}] {p.get('system', '')}: {head}"[:70]
            if t == "kpi":
                d = fmt_delta(p.get("delta_pct"), p.get("delta_window")) if p.get("delta_pct") is not None else ""
                value = p.get("value", "?")
                if p.get("unit") == "currency" and isinstance(value, (int, float)):
                    value = fmt_money(int(value), "BRL", "web")
                return f"{p.get('metric', '?')} = {value} {d}".strip()
            if t == "reminder":
                return f"{p.get('kind', '')}: {p.get('text', '')}"[:50]
            if t == "flash":
                return str(p.get("text", ""))[:50]
            if t == "resolved":
                return f"{p.get('system', '')} resolvido"
            if t == "summary":
                return (f"{p.get('kicker', 'FILA')}: +{fmt_money(p.get('amount_minor', 0), 'BRL', 'web')}"
                        f" · {p.get('payments', 0)} PG · {p.get('customers', 0)} CLI")
        except Exception:
            pass
        return t

    def register_pin_machinery(self, dispatch_item, tick_fx, tick_scroll, tick_kpi_wall_scroll):
        """app.py registra seus tickers Pi-side — engine só orquestra o dwell."""
        self._pin_machinery = {
            "dispatch": dispatch_item,
            "ticks": {"fx": tick_fx, "scroll": tick_scroll,
                      "kpi_wall_scroll": tick_kpi_wall_scroll},
        }

    def pin(self, item, duration_s=None, sticky=False, summarize=str):
        """Endpoints legados com duration>0 (e slideshow) → override manual."""
        dur = 0 if sticky else (duration_s or self.cfg["pin_default_s"])
        self._beats, self._beat_idx = [], 0
        self._pin = {"item": item, "loop_state": None, "expires": time.time() + dur,
                     "sticky": sticky, "summarize": summarize}
        self.state = "PIN"
        logger.info(f"PIN: {summarize} (dur={dur}s sticky={sticky})")

    def pin_blackout(self):
        """stop/clear legado — blackout sticky (intenção explícita)."""
        self.pin(None, sticky=True, summarize="blackout")

    def pin_slideshow(self, total_s=None, loop=True):
        """Slideshow legado: QueueManager manda os itens, engine orquestra."""
        if self._qm is None:
            return
        self._beats, self._beat_idx = [], 0
        self._pin = {"slideshow": True, "loop_state": None,
                     "sticky": loop, "expires": (time.time() + total_s) if total_s else 0,
                     "summarize": "slideshow"}
        self.state = "PIN"
        logger.info(f"PIN: slideshow (loop={loop})")

    def attach_queue(self, qm):
        self._qm = qm

    # ── leitura (status / espelho / ops) ───────────────────

    def status(self):
        s = self.store.state
        starts = list(self._announce_starts)  # cópia — deque muta na thread engine
        used = len([t for t in starts if time.time() - t < self.cfg["rate_window_s"]])
        active = self.store.active_incidents()
        return {
            "state": self.state,
            "current": self._current,
            "pending": [{"type": p["type"], "merged_n": p.get("merged_n", 1)}
                        for p in self.store.pending()],
            "budget": {"used": used, "max": self.cfg["rate_max"],
                       "window_s": self.cfg["rate_window_s"]},
            "badge": self._badge_n(),
            "alerts_active": sorted(active),
            "incidents_open": sum(1 for i in active.values()
                                  if not i.get("acked_at") and i["severity"] != "info"),
            "night": self.is_night(),
            "quiet_until": s.get("quiet_until") if self.is_quiet() else None,
            "caps": sorted(getattr(self.display, "caps", None) or set()),
            "day": {"received_minor": s["received_minor"], "payments": s["payments"],
                    "customers": s["customers"], "goal_pct":
                    (min(100, s["received_minor"] * 100 // s["goal_minor"])
                     if s.get("goal_minor") else None)},
        }

    def now(self):
        """O que o painel físico está mostrando (params = o que o Pico recebeu)."""
        n = dict(self._now) if self._now else None
        return {
            "server_time": time.time(),
            "state": self.state,
            "night": self.is_night(),
            "quiet_until": self.store.state.get("quiet_until") if self.is_quiet() else None,
            "brightness": (n or {}).get("params", {}).get("brightness", self._brightness()),
            "beat": n,
            "scene": getattr(self, "_active_scene_name", None),
        }

    def ops(self):
        """Tudo que a home da web precisa, numa chamada."""
        s = self.store.state
        now = time.time()
        st = self.status()
        sources = []
        for name, src in sorted(self.store.sources().items()):
            silent = now - src.get("last_seen", now)
            interval = src.get("interval_s")
            sources.append({
                "name": name, "last_seen": src.get("last_seen"), "last_type": src.get("last_type"),
                "events_today": src.get("events_today", 0), "interval_s": interval,
                "silent_s": round(silent, 1),
                "healthy": (silent <= self._deadman_after(interval)) if interval else None,
            })
        dcfg = self.store.digest_cfg()
        available = []
        for metric, slot in s["kpi_slots"].items():
            available.append({
                "spark": list(slot.get("hist") or [])[-28:],
                "metric": metric, "label": grammar.LABELS.get(metric, metric.upper()[:10]),
                "value": slot.get("value"), "unit": slot.get("unit", "count"),
                "ts": slot.get("ts"), "display": grammar.kpi_display(slot),
                "delta_pct": slot.get("delta_pct"), "delta_window": slot.get("delta_window"),
                "stale": grammar.kpi_stale(slot, now, dcfg["max_age_h"]),
            })
        pending = []
        for p in self.store.pending():
            ev = self._pending_to_event(p)
            pending.append({"type": p["type"], "merged_n": p.get("merged_n", 1),
                            "since": p.get("first_ts"),
                            "summary": self._summarize_event(ev) if ev else p["type"]})
        return {
            "now": self.now(),
            "day": {k: s[k] for k in ("day", "received_minor", "payments", "customers",
                                      "refunded_minor", "goal_minor")},
            "incidents": self.store.incidents_view(self._echo_offset_s),
            "echo_schedule_min": list(self.cfg["echo_min"]),
            "sources": sources,
            "latency": self.store.latency_today(),
            "rejected": s.get("rejected") or {"today": 0, "last": None},
            "dropped_today": s.get("dropped_today", 0),
            "pending": pending,
            "budget": st["budget"],
            "digest": {**dcfg, "available": available},
            "state": self.state, "night": st["night"], "quiet_until": st["quiet_until"],
            "caps": st["caps"],
            "scenes": {"active": self.scenes_view()["active"],
                       "names": ["Padrão"] + sorted(self.store.library())},
        }

    # ── helpers ────────────────────────────────────────────

    def _badge_n(self):
        open_n = sum(1 for i in self.store.active_incidents().values()
                     if not i.get("acked_at") and i["severity"] != "info")
        return len(self.store.pending()) + open_n

    def is_night(self, ts=None):
        h = time.localtime(ts).tm_hour if ts else time.localtime().tm_hour
        a, b = self.cfg["night"]
        return (h >= a) or (h < b)

    def _held(self):
        """P1 segurado (vai para a pending): noite ou modo silêncio."""
        return self.is_night() or self.is_quiet()

    def _brightness(self, alert=False):
        if self.is_night():
            return self.cfg["b_night_alert"] if alert else self.cfg["b_night"]
        return self.cfg["b_day"]

    def _budget_ok(self):
        now = time.time()
        while self._announce_starts and now - self._announce_starts[0] >= self.cfg["rate_window_s"]:
            self._announce_starts.popleft()
        if len(self._announce_starts) >= self.cfg["rate_max"]:
            return False
        return now - self._last_announce_start >= self.cfg["min_gap_s"]

    def _echo_offset_s(self, done):
        """Segundos desde o disparo até o eco nº done: [2,5,15,30,60] e +60/h."""
        sched = self.cfg["echo_min"]
        if done < len(sched):
            return sched[done] * 60
        return (sched[-1] + 60 * (done - len(sched) + 1)) * 60

    @staticmethod
    def _deadman_after(interval_s):
        return max(3 * interval_s, interval_s + 120)

    def _apply_side_effects(self, ev):
        """Atualiza agregados/slots/incidentes IMEDIATAMENTE. Retorna o efeito
        (kpi: mudou?; alert: ação do incidente) para decidir o que mostrar."""
        p = ev.payload
        if ev.type == "payment":
            self.store.add_payment(p["amount_minor"], p.get("customer"))
            if p.get("day_goal_minor"):
                self.store.set_goal(p["day_goal_minor"])
        elif ev.type == "refund":
            self.store.add_refund(p["amount_minor"])
        elif ev.type == "customer":
            self.store.add_customer()
        elif ev.type == "kpi":
            changed = self.store.update_kpi_slot(
                p["metric"], p["value"], p.get("delta_pct"), p.get("delta_window"),
                p.get("target_pct"), p.get("unit"),
                clear_delta=("delta_pct" in p and p["delta_pct"] is None), source=ev.source)
            if changed or p.get("rebase"):
                self._check_milestone(p["metric"], p["value"], p.get("unit"),
                                      rebase=bool(p.get("rebase")))
            return changed
        elif ev.type == "reminder":
            self.store.set_next_reminder(
                {"kind": p["kind"], "text": p["text"], "when": p["when"],
                 "urgent": bool(p.get("urgent")), "fired": {"soft": False, "strobe": False}})
        elif ev.type == "alert":
            ref = self._alert_ref(p)
            if p.get("resolved"):
                inc = self.store.resolve_incident(ref)
                return inc  # dict (houve o que resolver) ou None
            action, _ = self.store.open_incident(
                ref, p["severity"], (p.get("system") or "ALERTA").upper()[:8],
                p.get("headline", ""), p.get("detail") or "", ev.source)
            if action != "refreshed":
                self._digest_until = 0
            return action
        return None

    def _check_milestone(self, metric, value, unit, rebase=False):
        """Cruzou 50/60/…/100% da meta do slide? → cartão MARCO (1 vez por
        degrau). Primeira vez que vê a meta só anota o degrau atual — nada de
        comemorar retroativamente o que já tinha sido alcançado."""
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return
        goal = next((sl.get("goal") for sc in self.store.all_scenes() for sl in sc["slides"]
                     if sl.get("kind") == "metric" and sl.get("metric") == metric
                     and sl.get("goal")), None)
        if not goal:
            return
        level = min(10, int(value * 10 // goal))
        ms = self.store.state.setdefault("milestones", {})
        prev = ms.get(metric)
        if prev is None or prev.get("goal") != goal or rebase:
            ms[metric] = {"goal": goal, "level": level}
            return
        if level <= prev["level"]:
            return
        prev["level"] = level
        if level < 5:
            return
        mark = goal * level // 10
        label = "META!" if level >= 10 else f"META {level * 10}%"
        # hero = valor do degrau em dinheiro ("50K"); fora de moeda, o rótulo
        ev = Event("milestone", "wrapper", time.time(), None, {
            "label": label, "value": mark, "sparkle": True, "goal": goal,
            "level": level, "money": unit == "currency"})
        ev.log_id = self.store.log_event(
            "milestone", "wrapper", "announce",
            f"{metric}: {label} ({fmt_money(mark, 'BRL', 'web') if unit == 'currency' else mark})",
            {"label": label, "value": mark})
        logger.info(f"MARCO {metric} {label}")
        self._inbox.put((ev, False))

    def _display_event(self, ev, effect, replay):
        """Qual evento (se algum) vai para a tela."""
        if ev.type == "kpi":
            return None
        if ev.type != "alert":
            return ev
        p = ev.payload
        if p.get("resolved"):
            if replay or not isinstance(effect, dict):
                return None
            return self._resolved_event(effect, ev.source)
        if p["severity"] == "info":
            return None
        if replay or effect in ("opened", "reopened", "escalated"):
            return ev
        return None  # refreshed: incidente já está na tela/repouso — sem re-strobe

    @staticmethod
    def _resolved_event(inc, source):
        return Event("resolved", source, time.time(), None, {
            "system": inc.get("system"), "ref": inc.get("ref"),
            "duration_s": (inc.get("resolved_at") or time.time()) - inc.get("opened_at", time.time()),
        })

    def _queue_resolved_card(self, inc, source):
        ev = self._resolved_event(inc, source)
        ev.log_id = self.store.log_event(
            "alert", source, "resolved", f"[resolvido] {inc.get('system')}: {inc.get('headline', '')}"[:70],
            {"ref": inc.get("ref"), "resolved": True}, severity=inc.get("severity"), ref=inc.get("ref"))
        self._digest_until = 0
        self._inbox.put((ev, False))

    def _plan_for(self, ev, stale):
        if stale and ev.type in MONEY_CUSTOMER:
            return "digest-catchup"
        if ev.priority == "P0":
            return "alarm"
        if ev.priority == "P2":
            return "pending" if ev.type == "flash" else "digest"
        if stale or self._held():
            return "pending"
        if ev.type in PAYMENT_FAMILY and self.state in ("DIGEST", "COLLECT"):
            return "collect"
        if self.state in ("ANNOUNCE", "ALARM", "PIN", "COLLECT") or not self._budget_ok():
            return "pending"
        return "announce"

    # ── fontes / dead-man ──────────────────────────────────

    def _source_alive(self, source):
        """Produtor voltou: fecha o incidente de "mudo" dele (cartão verde)."""
        ref = f"mudo:{source}"
        if ref in self.store.active_incidents():
            self.resolve(ref, source="wrapper")

    def _housekeep(self, now):
        if now < self._housekeep_next:
            return
        self._housekeep_next = now + HOUSEKEEP_S
        # agenda virou de faixa? repouso troca de cena no ato (não espera 30 s)
        name = self.active_scene(now)[0]
        if name != getattr(self, "_active_scene_name", name):
            logger.info(f"cena: {self._active_scene_name} → {name}")
            self._active_scene_name = name
            self._digest_until = 0
        # dead-man: produtor com intervalo declarado ficou mudo
        active = self.store.active_incidents()
        for name, src in self.store.sources().items():
            interval = src.get("interval_s")
            if not interval or f"mudo:{name}" in active:
                continue
            silent = now - src.get("last_seen", now)
            if silent > self._deadman_after(interval):
                ev = Event("alert", "wrapper", now, None, {
                    "severity": "warn", "system": name.upper()[:8],
                    "headline": "sem sinal", "ref": f"mudo:{name}",
                })
                logger.warning(f"dead-man: {name} silencioso há {silent:.0f}s")
                self.submit(ev)
        # incidentes que ninguém fecha não podem ficar para sempre: warn/info
        # sem refresh por 6h e crítico silenciado sem refresh por 12h saem
        # calados (o histórico guarda o evento).
        for ref, inc in active.items():
            idle = now - inc.get("last_seen", now)
            if (inc["severity"] != "critical" and idle > 6 * 3600) or \
                    (inc.get("acked_at") and idle > 12 * 3600):
                self.store.resolve_incident(ref)
                self._digest_until = 0
                logger.info(f"incidente {ref} expirou sem refresh ({idle / 3600:.1f}h)")

    # ── o loop ─────────────────────────────────────────────

    def _run(self):
        logger.info("Engine loop running")
        last_side_save = 0.0
        while True:
            try:
                now = time.time()
                self._step(now)
                if now - last_side_save > 5:
                    self.store.save()
                    last_side_save = now
                time.sleep(TICK_S)
            except Exception as e:
                logger.error(f"Engine error: {e}", exc_info=True)
                time.sleep(1)

    def _step(self, now):
        """Um tick da máquina (separado do loop para os testes com relógio falso)."""
        self.store.rotate_day_if_needed()
        self._drain_inbox(now)
        if self.guest_mode:
            guest.render(self, now)
            self._housekeep(now)
            return

        if self.state == "PIN":
            self._tick_pin(now)
        elif self.state == "COLLECT":
            self._tick_collect(now)
        elif self.state in ("ANNOUNCE", "ALARM"):
            self._tick_playback(now)
        elif self.state == "DIGEST":
            self._tick_digest(now)

        self._check_reminders(now)
        self._check_echoes(now)
        self._housekeep(now)
        self._watchdog()

    def _drain_inbox(self, now):
        while True:
            try:
                ev, stale = self._inbox.get_nowait()
            except queue_mod.Empty:
                return
            if not self.guest_mode:
                self._ingest(ev, stale, now)

    def _ingest(self, ev, stale, now):
        prio = ev.priority
        if stale and ev.type in MONEY_CUSTOMER:
            self._catchup_armed = True
            logger.info(f"stale {ev.type} → digest (catchup armed)")
            return
        if prio == "P0":
            self._start_alarm(ev, now)
            return
        if prio == "P1":
            if ev.type in PAYMENT_FAMILY and self.state in ("DIGEST", "COLLECT") \
                    and not self._held():
                # janela de coalescing: abre em DIGEST, absorve em COLLECT
                if self.state == "DIGEST":
                    self._collect_batch = []
                    self._collect_until = now + self.cfg["collect_ms"] / 1000
                else:
                    # rajada: renova meia janela (absorve lote de poller)
                    self._collect_until = max(self._collect_until, now + 0.5)
                self._collect_batch.append(ev)
                self.state = "COLLECT"
                return
            self.store.merge_into_pending(ev, self.cfg["merge_ms"])
            logger.info(f"P1 {ev.type} → pending (badge {self._badge_n()})")
            return
        # P2
        if ev.type == "flash":
            self.store.merge_into_pending(ev, self.cfg["merge_ms"])
        logger.info(f"P2 {ev.type} → slot/digest")

    # ── estados ────────────────────────────────────────────

    def _tick_collect(self, now):
        if now < self._collect_until:
            return
        batch = self._collect_batch
        self._collect_batch = []
        if not batch:
            self.state = "DIGEST"
            return
        ids = [e.log_id for e in batch]
        ev = batch[0]
        if len(batch) > 1 and all(e.type == "payment" for e in batch):
            # contexto do lote = SOMA do lote (v2 mostrava o 1º valor "×N")
            ev = Event("payment", batch[-1].source, batch[0].occurred_at, None, {
                "amount_minor": sum(e.payload["amount_minor"] for e in batch),
                "currency": batch[0].payload.get("currency", "BRL"),
                "customer": batch[-1].payload.get("customer"),
            })
        self._start_announce(ev, now, merged_n=len(batch), log_ids=ids)

    def _start_announce(self, ev, now, merged_n=1, log_ids=None, count_budget=True):
        beats, meta = grammar.compile_announcement(
            ev, self.store, caps=getattr(self.display, "caps", None) or set(),
            night=self.is_night(), brightness=self._brightness(), merged_n=merged_n)
        if count_budget:
            self._announce_starts.append(now)
            self._last_announce_start = now
        self.store.mark_shown(log_ids if log_ids is not None else [ev.log_id], now)
        self._begin_playback(beats, "ANNOUNCE", meta)
        logger.info(f"ANNOUNCE {ev.type} (merged×{merged_n}, {len(beats)} beats)")

    def _start_alarm(self, ev, now):
        # P0s em sequência: durante o strobe do anterior, espera na FILA DE
        # ALARMES (v2 punha na pending, onde fundia com warn e podia cair)
        if self.state == "ALARM" and self._alarm_just_started(now):
            self._alarm_queue.append(ev)
            return
        # P0 preemptou um COLLECT aberto: lote não pode ficar órfão — vira
        # pending (o dia já contabilizou; só o anúncio ficou devendo).
        if self.state == "COLLECT" and self._collect_batch:
            for bev in self._collect_batch:
                self.store.merge_into_pending(bev, self.cfg["merge_ms"])
            logger.info(f"COLLECT preemptado por P0 → {len(self._collect_batch)} eventos na pending")
            self._collect_batch = []
        p = dict(ev.payload)
        p["_caps"] = getattr(self.display, "caps", None) or set()
        beats = grammar.compile_alarm(
            Event(ev.type, ev.source, ev.occurred_at, ev.idempotency_key, p),
            night=self.is_night(), brightness=self._brightness(alert=True))
        ref = self._alert_ref(p)
        self.store.incident_fired(ref)
        self.store.mark_shown([ev.log_id], now)
        self._begin_playback(beats, "ALARM", {"type": "alert:critical", "ref": ref})
        logger.warning(f"ALARM {p.get('system')} — {p.get('headline')}")

    def _alarm_just_started(self, now):
        return now - getattr(self, "_alarm_started_at", 0) < 4.0

    def _begin_playback(self, beats, state, meta):
        self._beats, self._beat_idx = beats, 0
        self.state = state
        self._current = {"type": meta.get("type"), "phase": "herald"}
        if state == "ALARM":
            self._alarm_started_at = time.time()
        self._play_current_beat()

    def _show(self, beat):
        """dispatch + registro do que o Pico recebeu (espelho fiel na web)."""
        dispatch(self.display, beat)
        kind = beat["kind"]
        params = beat["cfg"] if kind == "announcement" else \
            {k: v for k, v in beat.items() if k not in ("kind", "duration_ms")}
        self._now = {"kind": kind, "started_at": time.time(),
                     "duration_ms": beat.get("duration_ms", 0), "params": params}

    def _play_current_beat(self):
        if self._beat_idx >= len(self._beats):
            self._finish_playback()
            return
        beat = self._beats[self._beat_idx]
        self._show(beat)
        self._beat_until = time.time() + beat["duration_ms"] / 1000
        self._current = {"type": self._current.get("type") if isinstance(self._current, dict) else None,
                         "phase": f"beat{self._beat_idx + 1}/{len(self._beats)}"}

    def _tick_playback(self, now):
        if now < self._beat_until:
            return
        self._beat_idx += 1
        if self._beat_idx < len(self._beats):
            self._play_current_beat()
        else:
            self._finish_playback()

    def _finish_playback(self):
        was = self.state
        self._beats, self._beat_idx = [], 0
        self._current = None
        self.state = "DIGEST"
        self._digest_until = 0  # força re-dispatch imediato do idle
        logger.info(f"{was} → DIGEST (re-dispatch)")

    def _tick_pin(self, now):
        pin = self._pin
        if pin is None:
            self.state = "DIGEST"
            return
        machinery = self._pin_machinery

        if pin.get("slideshow"):
            if pin["loop_state"] is None:
                item = self._qm.pop() if self._qm else None
                if item is not None:
                    self.display.stop_animation()
                    logger.info(f"PIN slide → {_summarize_item(item)}")
                    pin["loop_state"] = machinery["dispatch"](item)
                    self._mark_static(_summarize_item(item))
            else:
                self._tick_loop_state(pin)
            if not pin["sticky"] and now >= pin["expires"]:
                self._exit_pin()
            return

        # cena do Estúdio (nativa no Pico, mesma máquina do repouso)
        if pin.get("scene") is not None:
            if not pin.get("started"):
                pin["started"] = True
                self.display.start_digest(pin["scene"])
                self._digest_started = True
                self._now = {"kind": "digest", "started_at": time.time(),
                             "duration_ms": 0, "params": pin["scene"]}
                self._current = {"type": "scene", "phase": "pin"}
            if now >= pin["expires"]:
                self._exit_pin()
            return

        # blackout (stop/clear legado)
        if pin.get("item") is None:
            if not pin.get("blackout_done"):
                self._show({"kind": "blackout"})
                pin["blackout_done"] = True
                self._current = {"type": "blackout", "phase": "sticky"}
            return  # sticky para sempre até próximo PIN/P0/evento

        # item único
        if pin["loop_state"] is None and not pin.get("started"):
            pin["started"] = True
            self.display.stop_animation()
            pin["loop_state"] = machinery["dispatch"](pin["item"])
            self._mark_static(str(pin.get("summarize", "")))
        elif pin["loop_state"] is not None:
            self._tick_loop_state(pin)
        if not pin["sticky"] and now >= pin["expires"]:
            self._exit_pin()

    def _mark_static(self, summary):
        """Push manual (legado): o Pi conhece o frame → web usa /preview."""
        self._now = {"kind": "static", "started_at": time.time(), "duration_ms": 0,
                     "params": {"summary": summary[:60]}}

    def _tick_loop_state(self, pin):
        kind = pin["loop_state"].get("kind")
        tick = self._pin_machinery.get("ticks", {}).get(kind)
        if tick:
            tick(pin["loop_state"])
            if pin["loop_state"].get("done"):
                pin["loop_state"] = None

    def _exit_pin(self):
        logger.info("PIN expired → DIGEST")
        if self._qm:
            self._qm.clear()
        self._pin = None
        self.state = "DIGEST"
        self._digest_until = 0

    def _build_digest_cfg(self, scene=None):
        """cfg do digest nativo (spec §4.4 + cena v3.1) a partir do store."""
        import calendar as _cal
        if scene is None:
            name, scene, _, _, _ = self.active_scene()
            self._active_scene_name = name
        cfg = grammar.digest_cfg(self.store, scene)
        cfg["slots"] = cfg["slots"][:DIGEST_MAX_SLOTS]
        st = self.store.state
        active = self.store.active_incidents()
        ticker_bits = []
        for inc in [i for i in active.values() if i["severity"] == "critical"
                    or (i["severity"] == "warn" and not i.get("acked_at"))][:3]:
            ticker_bits.append(f"{inc.get('system', '?')[:8]} {grammar.short_reason(inc.get('headline', ''))}".strip())
        pend = self.store.pending()
        if pend:
            ticker_bits.append(f"+{len(pend)} FILA")
        hot = any(i["severity"] == "critical" and not i.get("acked_at") for i in active.values())
        cfg.update({
            # ticker só quando há o que avisar (incidente/fila): o rodapé com
            # os pontos da roda é mais limpo que "N PG HOJE" repetindo o slot
            "ticker": " / ".join(ticker_bits)[:self.cfg["ticker_max"]],  # '·' sai em branco na font6
            "badge": self._badge_n(),
            "badge_red": 1 if hot else 0,
            "brightness": self._brightness(),
            "pi_unix_sec": int(_cal.timegm(time.localtime())),
        })
        return cfg

    def active_scene(self, now=None):
        """(nome, cena, motivo, entry_id, até). Incidente crítico aberto >
        1ª faixa da agenda que casa > Padrão."""
        from . import scene as _scene
        if self.guest_mode:
            return guest.NAME, guest.home_scene(), "guest", None, None
        now = now or time.time()
        st = self.store.state
        lib = self.store.library()
        inc_name = st.get("incident_scene")
        if inc_name and inc_name in lib and any(
                i["severity"] == "critical" and not i.get("acked_at")
                for i in self.store.active_incidents().values()):
            return inc_name, lib[inc_name]["scene"], "incident", None, None
        lt = time.localtime(now)
        for e in st.get("schedule") or []:
            if _scene.entry_matches(e, lt):
                name = e["scene"]
                sc = self.store.digest_cfg() if name == _scene.DEFAULT_NAME else \
                    (lib.get(name) or {}).get("scene")
                if sc:
                    return name, sc, "schedule", e["id"], _scene.entry_until(e, now, lt)
        return _scene.DEFAULT_NAME, self.store.digest_cfg(), "default", None, None

    def scenes_view(self):
        name, _, reason, entry_id, until = self.active_scene()
        lib = self.store.library()
        return {
            "library": [{"name": n, "scene": v["scene"], "updated_at": v.get("updated_at")}
                        for n, v in sorted(lib.items())],
            "schedule": list(self.store.state.get("schedule") or []),
            "incident_scene": self.store.state.get("incident_scene"),
            "active": {"name": name, "reason": reason, "entry_id": entry_id, "until": until},
        }

    @staticmethod
    def ops_label(metric):
        return grammar.LABELS.get(metric, metric.upper()[:10])

    def preview_digest(self, scene):
        """Rascunho do Estúdio → cfg do Pico, com dados ao vivo, sem aplicar."""
        return self._build_digest_cfg(scene)

    def pin_scene(self, scene, seconds):
        """Mostra uma cena AGORA por N s (PIN; P0 ainda preempta)."""
        cfg = self._build_digest_cfg(scene)
        self._beats, self._beat_idx = [], 0
        self._pin = {"scene": cfg, "loop_state": None, "expires": time.time() + seconds,
                     "sticky": False, "summarize": "cena do Estúdio"}
        self.state = "PIN"
        logger.info(f"PIN: cena do Estúdio por {seconds}s")
        return self._pin["expires"]

    def _tick_digest(self, now):
        # P0 que esperou o strobe de outro: alarme já, ignora budget/gap/noite
        if self._alarm_queue:
            self._start_alarm(self._alarm_queue.popleft(), now)
            return
        if not self._held() and self._budget_ok():
            if self._promote_pending(now):
                return
            if self._catchup_armed:
                self._catchup_armed = False
                self._fire_catchup(now)
                return
        self._render_digest(now)

    def _promote_pending(self, now):
        """Fila → tela. ≥2 itens de dinheiro/cliente (ou algum com >10 min)
        viram UM cartão de resumo; o resto sai um a um (FIFO)."""
        pend = self.store.pending()
        if not pend:
            return False
        mc = [p for p in pend if p["type"] in MONEY_CUSTOMER]
        if len(mc) >= 2 or any(now - p.get("first_ts", now) > 600 for p in mc):
            taken = self.store.take_pending(lambda p: p["type"] in MONEY_CUSTOMER)
            pay = [p for p in taken if p["type"] == "payment"]
            ref = [p for p in taken if p["type"] == "refund"]
            cli = [p for p in taken if p["type"] == "customer"]
            night = any(self.is_night(p.get("first_ts")) for p in taken)
            ev = Event("summary", "wrapper", now, None, {
                "kicker": "NOITE" if night else "RESUMO",
                "refunds": sum(p.get("merged_n", 1) for p in ref),
                "amount_minor": sum(p.get("amount_minor", 0) for p in pay)
                                - sum(abs(p.get("amount_minor", 0)) for p in ref),
                "payments": sum(p.get("merged_n", 1) for p in pay),
                "customers": sum(p.get("merged_n", 1) for p in cli),
                "customer": (cli[-1].get("name") if cli else None),
            })
            ids = [i for p in taken for i in p.get("log_ids", [])]
            self._start_announce(ev, now, log_ids=ids)
            return True
        item = self.store.pop_pending()
        ev = self._pending_to_event(item)
        if ev is None:
            return False
        self._start_announce(ev, now, merged_n=item.get("merged_n", 1),
                             log_ids=item.get("log_ids", []))
        return True

    def _render_digest(self, now):
        caps = getattr(self.display, "caps", None) or set()
        if "digest" in caps:
            # Modo nativo: sobe uma vez; soft-update a cada 30s pega conteúdo
            # novo (slot HOJE, badge, minutos do incidente) sem resetar a rotação.
            if now >= self._digest_until:
                cfg = self._build_digest_cfg()
                running = self.display._anim_mode == "digest" and self.display.is_animating
                if running and self._digest_started and self._now and self._now["kind"] == "digest":
                    self.display.update_digest(cfg)
                    self._now["params"] = cfg  # soft: mantém started_at (timeline)
                else:
                    self.display.start_digest(cfg)
                    self._digest_started = True
                    self._now = {"kind": "digest", "started_at": time.time(),
                                 "duration_ms": 0, "params": cfg}
                self._current = {"type": "digest", "phase": "rest"}
                self._digest_until = now + 30.0
            return
        # Fallback (sem firmware novo): rotaciona kpi_clock por slot (o
        # kpi_clock já tem relógio próprio: slot-relógio fica de fora).
        if now >= self._digest_until:
            slots = [x for x in grammar.digest_slots(self.store, now, self.active_scene(now)[1])
                     if "clock" not in x]
            if not slots:
                slots = [{"label": "PAINEL", "hero": grammar.fmt_hhmm(now), "context": "ok",
                          "rgb": list(grammar.PALETTE["warm"])}]
            slot = slots[self._digest_slot_i % len(slots)]
            self._show({
                "kind": "kpi_clock",
                "label": slot["label"], "value": slot["hero"],
                "amount": slot["context"], "rgb": slot["rgb"],
                "brightness": self._brightness(),
                "duration_ms": 0,
            })
            self._current = {"type": f"digest:{slot['label']}", "phase": "rest"}
            self._digest_slot_i += 1
            self._digest_until = now + DIGEST_SLOT_S

    def _pending_to_event(self, pend):
        p = {k: v for k, v in pend.items()
             if k not in ("ts", "merged_n", "log_ids", "first_ts", "day", "type")}
        if pend.get("day"):
            p["_day"] = pend["day"]  # grammar: pagamento de ontem ≠ total de hoje
        try:
            return Event(pend["type"], "wrapper", time.time(), None, p)
        except Exception:
            return None

    def _fire_catchup(self, now):
        # volta de queda: resumo do que entrou enquanto o painel estava fora
        # (v2 saía como MARCO com brilho e glifo "K" — "633 mil"?)
        ev = Event("catchup", "wrapper", now, None, {})
        beats, _ = grammar.compile_announcement(
            ev, self.store, caps=getattr(self.display, "caps", None) or set(),
            night=self.is_night(), brightness=self._brightness())
        self._announce_starts.append(now)
        self._last_announce_start = now
        self._begin_playback(beats, "ANNOUNCE", {"type": "catchup"})

    # ── agendamentos ───────────────────────────────────────

    def _check_reminders(self, now):
        rem = self.store.get_next_reminder()
        if not rem or self.state not in ("DIGEST",):
            return
        when = rem["when"]
        fired = rem.get("fired", {})
        # só descarta se o strobe JÁ tocou — reminder perdido enquanto o
        # painel estava em PIN ainda dispara ao voltar ao DIGEST.
        if when + 300 < now and fired.get("strobe"):
            self.store.set_next_reminder(None)
            return
        if not fired.get("strobe") and now >= when:
            fired["strobe"] = True
            self.store.set_next_reminder(rem)
            self._announce_reminder(rem, strobe=True)
        elif not fired.get("soft") and when - now <= 600:
            fired["soft"] = True
            self.store.set_next_reminder(rem)
            self._announce_reminder(rem, strobe=False)

    def _announce_reminder(self, rem, strobe):
        p = dict(rem); p.update({"kind": rem["kind"], "text": rem["text"],
                                 "when": rem["when"], "urgent": strobe})
        ev = Event("reminder", "wrapper", time.time(), None, p)
        caps = getattr(self.display, "caps", None) or set()
        beats, _ = grammar.compile_announcement(
            ev, self.store, caps=caps, night=self.is_night(), brightness=self._brightness())
        if strobe and "announcement" not in caps:
            beats = [{"kind": "text_fx", "effect": "flash", "text": rem["text"][:10],
                      "rgb": [180, 70, 255], "brightness": self._brightness(),
                      "duration_ms": 2000}] + beats[1:]
        self._announce_starts.append(time.time())
        self._last_announce_start = time.time()
        self._begin_playback(beats, "ANNOUNCE", {"type": f"reminder:{rem['kind']}"})

    def _check_echoes(self, now):
        # noite: ninguém no escritório — o eco devido sai na 1ª checagem da manhã
        if now < self._echo_next_check or self.state != "DIGEST" or self.is_night():
            return
        self._echo_next_check = now + 30
        for ref, inc in self.store.active_incidents().items():
            if inc.get("severity") != "critical" or inc.get("acked_at"):
                continue
            done = inc.get("echoes_done", 0)
            if now - inc.get("last_fire", now) >= self._echo_offset_s(done):
                self.store.incident_echo_done(ref)
                beats = grammar.compile_echo(inc, self._brightness(alert=True),
                                             caps=getattr(self.display, "caps", None) or set())
                self._begin_playback(beats, "ANNOUNCE", {"type": f"echo:{inc.get('system')}"})
                logger.info(f"echo {ref} (nº {done + 1})")
                return  # UM eco por ciclo — o próximo pega no tick seguinte

    # ── watchdog ───────────────────────────────────────────

    def _watchdog(self):
        err = getattr(self.display, "last_error", None)
        if err is not None and err != self._last_error_seen:
            self._last_error_seen = err
            logger.warning("watchdog: display.last_error — re-dispatch do beat corrente")
            if self.state in ("ANNOUNCE", "ALARM") and 0 < self._beat_idx < len(self._beats):
                self._play_current_beat()
            elif self.state == "DIGEST":
                self._digest_until = 0
        elif err is None:
            self._last_error_seen = None
