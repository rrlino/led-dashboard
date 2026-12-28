"""Estado persistido do wrapper — data/events.json (spec §3.3).

Write atômico (tmp+rename) com throttle de 1s. Rotação diária à meia-noite
local (zera contadores do dia, mantém dedupe). Restart não zera o "hoje".

v3 (out/2026):
- incidentes são objetos de primeira classe (abrir/refrescar/silenciar/resolver)
  em vez do dict `alerts` — re-disparo do mesmo ref NÃO re-estroba;
- histórico separado: `log` (eventos que importam) e `kpi_log` (só mudanças de
  valor) — antes 3 KPIs repetidos a cada 5 min expulsavam pagamentos em ~8 h;
- cada entrada do histórico guarda occurred_at → shown_at (latência real);
- `sources` (quem produz, quando foi visto, intervalo declarado) alimenta o
  dead-man: produtor mudo vira incidente;
- `rejected` conta 400/422 — antes 243 rejeições/dia sumiam sem rastro.
"""

import json
import os
import threading
import time
from pathlib import Path

DEDUPE_MAX = 256
DEDUPE_TTL_S = 24 * 3600
LOG_MAX = 500        # eventos que importam (pagamento, cliente, alerta…)
KPI_LOG_MAX = 200    # só mudanças de valor de KPI
PENDING_CAP = 3
RESOLVED_KEEP_S = 48 * 3600

DEFAULT_DIGEST = {"metrics": ["mrr", "active_customers", "inadimplentes"], "max_age_h": 6}

INCIDENT_SEV_RANK = {"info": 0, "warn": 1, "critical": 2}


class WrapperStore:
    def __init__(self, path="data/events.json"):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # RLock: métodos compostos (ex.: view de incidentes) chamam helpers
        self._lock = threading.RLock()
        self._last_save = 0.0
        self.state = self._load()

    # ── persistence ────────────────────────────────────────

    def _fresh_state(self, day):
        return {
            "day": day,
            "received_minor": 0,
            "payments": 0,
            "customers": 0,
            "refunded_minor": 0,
            "goal_minor": None,
            "dedupe": [],          # [[key, ts], ...] LRU
            "pending": [],         # eventos P1 aguardando budget/gap/noite/silêncio
            "incidents": {},       # ref → incidente (ver open_incident)
            "kpi_slots": {},       # metric → {value, delta_pct, label, target_pct, unit, ts}
            "next_reminder": None, # {kind, text, when, urgent, fired:{soft,strobe}}
            "caps": [],
            "saved_at": 0,
            "log": [],             # [{id, ts, occurred_at, shown_at, latency_s, type, source, plan, summary, severity, ref, payload}]
            "kpi_log": [],
            "next_log_id": 1,
            "sources": {},         # name → {last_seen, last_type, events_today, interval_s}
            "rejected": {"today": 0, "last": None},
            "dropped_today": 0,    # P1 que caiu do overflow da pending (agregado do dia já contou)
            "digest_cfg": dict(DEFAULT_DIGEST),
            "quiet_until": None,
            "milestones": {},      # metric → {goal, level} (degrau de 10% já anunciado)
            "scene_library": {},   # nome → {scene, updated_at} (v3.4)
            "schedule": [],        # [{id, scene, days, start, end}] — 1ª que casa vence
            "incident_scene": None,
        }

    def _load(self):
        try:
            with open(self.path) as f:
                s = json.load(f)
        except Exception:
            return self._fresh_state(self._today())
        base = self._fresh_state(s.get("day", self._today()))
        base.update({k: v for k, v in s.items() if k in base})
        # migração v2 → v3: `alerts` (ref → {active, sev, ...}) vira `incidents`
        for ref, a in (s.get("alerts") or {}).items():
            if ref in base["incidents"] or not a.get("active"):
                continue
            base["incidents"][ref] = self._new_incident(
                ref, a.get("sev", "critical"), ref.split(":")[0].upper()[:8],
                "", "", "migrado", a.get("since") or time.time())
        # métricas com nome inválido (lixo de uso errado do CLI) saem
        import re as _re
        base["kpi_slots"] = {m: v for m, v in base["kpi_slots"].items()
                             if _re.fullmatch(r"[a-z0-9_]+", m)}
        # migração do log v2: separa KPI do resto (o v2 misturava tudo)
        if base["log"] and any(e.get("type") == "kpi" for e in base["log"]):
            base["kpi_log"] = ([e for e in base["log"] if e.get("type") == "kpi"]
                               + base["kpi_log"])[-KPI_LOG_MAX:]
            base["log"] = [e for e in base["log"] if e.get("type") != "kpi"]
        return base

    @staticmethod
    def _today():
        return time.strftime("%Y-%m-%d", time.localtime())

    def save(self, force=False):
        now = time.time()
        if not force and now - self._last_save < 1.0:
            return
        with self._lock:
            self._last_save = now
            self.state["saved_at"] = now
            tmp = self.path.with_suffix(".tmp")
            try:
                with open(tmp, "w") as f:
                    json.dump(self.state, f, ensure_ascii=False)
                os.replace(tmp, self.path)
            except Exception:
                pass  # persistência é best-effort; memória manda

    # ── histórico (replay + latência) ──────────────────────

    def log_event(self, type_, source, plan, summary, payload, occurred_at=None,
                  severity=None, ref=None):
        """Append no histórico. KPI vai para o anel próprio. Retorna o id."""
        with self._lock:
            eid = self.state.get("next_log_id", 1)
            self.state["next_log_id"] = eid + 1
            now = time.time()
            entry = {
                "id": eid,
                "ts": now,
                "occurred_at": occurred_at or now,
                "shown_at": None,
                "latency_s": None,
                "type": type_,
                "source": source,
                "plan": plan,
                "summary": summary,
                "severity": severity,
                "ref": ref,
                "payload": payload,
            }
            key, cap = ("kpi_log", KPI_LOG_MAX) if type_ == "kpi" else ("log", LOG_MAX)
            log = self.state.setdefault(key, [])
            log.append(entry)
            if len(log) > cap:
                del log[:len(log) - cap]
            return eid

    def set_plan(self, eid, plan):
        with self._lock:
            e = self._find_entry(eid)
            if e is not None:
                e["plan"] = plan

    def mark_shown(self, ids, ts=None):
        """Carimba shown_at/latência (só a 1ª vez — eco/replay não re-carimba)."""
        ts = ts or time.time()
        with self._lock:
            for eid in ids or ():
                e = self._find_entry(eid)
                if e is not None and e.get("shown_at") is None:
                    e["shown_at"] = ts
                    e["latency_s"] = round(max(0.0, ts - (e.get("occurred_at") or e["ts"])), 1)

    def _find_entry(self, eid):
        if eid is None:
            return None
        # busca reversa: o alvo quase sempre é recente
        for e in reversed(self.state.get("log", [])):
            if e.get("id") == eid:
                return e
        return None

    def history(self, limit=50, kind="events"):
        key = "kpi_log" if kind == "kpi" else "log"
        with self._lock:
            return [dict(e) for e in reversed(self.state.get(key, []))][:limit]

    def history_entry(self, eid):
        for key in ("log", "kpi_log"):
            for e in self.state.get(key, []):
                if e.get("id") == eid:
                    return e
        return None

    def latency_today(self, sample_max=60):
        """p50/p95/max do occurred_at → shown_at dos eventos mostrados hoje."""
        start = time.mktime(time.strptime(self.state["day"], "%Y-%m-%d"))
        with self._lock:
            rows = [e for e in self.state.get("log", [])
                    if e.get("latency_s") is not None and (e.get("shown_at") or 0) >= start
                    and e.get("source") != "wrapper"]
        lat = sorted(e["latency_s"] for e in rows)

        def pct(p):
            if not lat:
                return None
            return lat[min(len(lat) - 1, int(round(p * (len(lat) - 1))))]

        return {
            "n": len(lat), "p50_s": pct(0.5), "p95_s": pct(0.95),
            "max_s": lat[-1] if lat else None,
            "samples": [{"id": e["id"], "type": e["type"], "ts": e["shown_at"],
                         "latency_s": e["latency_s"], "summary": e.get("summary", "")}
                        for e in rows[-sample_max:]],
        }

    def rotate_day_if_needed(self):
        today = self._today()
        if self.state.get("day") != today:
            # pending/reminder/log/incidentes SOBREVIVEM à rotação; o histórico
            # do dia fechado é arquivado em data/history/<day>.json.
            old_day = self.state.get("day", today)
            keep = {k: self.state.get(k) for k in (
                "dedupe", "caps", "incidents", "kpi_slots", "pending", "next_reminder",
                "log", "kpi_log", "next_log_id", "sources", "digest_cfg", "quiet_until",
                "milestones", "scene_library", "schedule", "incident_scene")}
            for src in (keep["sources"] or {}).values():
                src["events_today"] = 0
            try:
                hist_dir = self.path.parent / "history"
                hist_dir.mkdir(parents=True, exist_ok=True)
                start = time.mktime(time.strptime(old_day, "%Y-%m-%d"))
                day_log = [e for e in keep["log"] if start <= e.get("ts", 0) < start + 86400]
                with open(hist_dir / f"{old_day}.json", "w") as f:
                    json.dump({"day": old_day, "log": day_log,
                               "totals": {k: self.state.get(k) for k in (
                                   "received_minor", "payments", "customers", "refunded_minor")},
                               "rejected": self.state.get("rejected"),
                               "dropped": self.state.get("dropped_today", 0)},
                              f, ensure_ascii=False)
            except Exception:
                pass  # arquivo é best-effort; o log segue vivo no estado
            self.state = self._fresh_state(today)
            self.state.update({k: v for k, v in keep.items() if v is not None})
            self.save(force=True)

    # ── dedupe ─────────────────────────────────────────────

    def check_and_add_dedupe(self, key):
        """True se é duplicado (dentro de 24h); False e registra se novo."""
        if not key:
            return False
        now = time.time()
        with self._lock:
            entries = [e for e in self.state["dedupe"] if now - e[1] < DEDUPE_TTL_S]
            if any(e[0] == key for e in entries):
                self.state["dedupe"] = entries
                return True
            entries.append([key, now])
            self.state["dedupe"] = entries[-DEDUPE_MAX:]
            return False

    # ── day aggregates ─────────────────────────────────────

    def add_payment(self, amount_minor, customer=None):
        with self._lock:
            self.state["received_minor"] += amount_minor
            self.state["payments"] += 1

    def add_refund(self, amount_minor):
        with self._lock:
            self.state["refunded_minor"] += abs(amount_minor)

    def add_customer(self):
        with self._lock:
            self.state["customers"] += 1

    def set_goal(self, goal_minor):
        with self._lock:
            self.state["goal_minor"] = goal_minor

    # ── pending queue (P1 budget-gated) ────────────────────

    pending_cap = PENDING_CAP

    def pending(self):
        with self._lock:
            return [dict(p) for p in self.state["pending"]]

    def set_pending(self, items):
        with self._lock:
            self.state["pending"] = list(items)

    @staticmethod
    def _merge_key(type_, payload):
        """Alertas só fundem com o MESMO ref (antes fundiam por type: um warn
        da API engolia o headline de um warn do SERVER). flash/reminder nunca
        fundem — cada um tem texto próprio."""
        if type_ in ("flash", "reminder", "resolved"):
            return None
        if type_ == "alert":
            return ("alert", payload.get("ref") or payload.get("system"))
        return (type_,)

    def merge_into_pending(self, event, merge_ms):
        """Funde na pending (Σ amount, N, último customer, log_ids). Overflow
        derruba o P1 mais antigo — nunca some calado: conta em dropped_today."""
        now = time.time()
        key = self._merge_key(event.type, event.payload)
        with self._lock:
            pend = self.state["pending"]
            if key is not None:
                for it in pend:
                    if self._merge_key(it["type"], it) == key and \
                            (now - it.get("ts", 0)) * 1000 < merge_ms:
                        if "amount_minor" in event.payload:
                            it["amount_minor"] = it.get("amount_minor", 0) + event.payload["amount_minor"]
                        it["merged_n"] = it.get("merged_n", 1) + 1
                        if event.payload.get("customer"):
                            it["customer"] = event.payload["customer"]
                        if event.log_id is not None:
                            it.setdefault("log_ids", []).append(event.log_id)
                        it["ts"] = now
                        return True
            entry = {"type": event.type, "ts": now, "merged_n": 1,
                     "day": self.state["day"], "first_ts": now,
                     "log_ids": [event.log_id] if event.log_id is not None else []}
            # payload inteiro (JSON-safe) — whitelist antiga descartava campos
            entry.update({k: v for k, v in event.payload.items() if not k.startswith("_")})
            pend.append(entry)
            if len(pend) > self.pending_cap:
                # resumo de dinheiro/cliente é re-derivável do agregado do dia;
                # alerta warn tem prioridade de ficar
                order = sorted(range(len(pend)),
                               key=lambda i: (pend[i]["type"] == "alert", i))
                drop = set(order[:len(pend) - self.pending_cap])
                self.state["dropped_today"] = self.state.get("dropped_today", 0) + len(drop)
                pend[:] = [p for i, p in enumerate(pend) if i not in drop]
            return False

    def pop_pending(self):
        with self._lock:
            if not self.state["pending"]:
                return None
            return self.state["pending"].pop(0)

    def take_pending(self, predicate):
        """Remove e devolve todos os itens da pending que casam o predicado."""
        with self._lock:
            taken = [p for p in self.state["pending"] if predicate(p)]
            self.state["pending"] = [p for p in self.state["pending"] if not predicate(p)]
            return taken

    # ── incidentes ─────────────────────────────────────────

    @staticmethod
    def _new_incident(ref, severity, system, headline, detail, source, now):
        return {"ref": ref, "system": system, "severity": severity,
                "headline": headline, "detail": detail, "source": source,
                "opened_at": now, "last_seen": now, "count": 1,
                "acked_at": None, "resolved_at": None,
                "echoes_done": 0, "last_fire": now}

    def open_incident(self, ref, severity, system, headline, detail="", source=""):
        """Abre ou refresca. Retorna (ação, incidente):
        opened · reopened (estava resolvido) · escalated (warn→critical) · refreshed."""
        now = time.time()
        with self._lock:
            inc = self.state["incidents"].get(ref)
            if inc is None or inc.get("resolved_at"):
                action = "opened" if inc is None else "reopened"
                inc = self._new_incident(ref, severity, system, headline, detail, source, now)
                self.state["incidents"][ref] = inc
                return action, dict(inc)
            inc["last_seen"] = now
            inc["count"] = inc.get("count", 1) + 1
            if headline:
                inc["headline"] = headline
            if detail:
                inc["detail"] = detail
            if INCIDENT_SEV_RANK.get(severity, 0) > INCIDENT_SEV_RANK.get(inc["severity"], 0):
                inc["severity"] = severity
                inc["acked_at"] = None       # escalou: o silêncio anterior não vale mais
                inc["echoes_done"] = 0
                inc["last_fire"] = now
                return "escalated", dict(inc)
            return "refreshed", dict(inc)

    def incident_fired(self, ref):
        with self._lock:
            if ref in self.state["incidents"]:
                self.state["incidents"][ref]["last_fire"] = time.time()

    def incident_echo_done(self, ref):
        with self._lock:
            inc = self.state["incidents"].get(ref)
            if inc:
                inc["echoes_done"] = inc.get("echoes_done", 0) + 1

    def ack_incident(self, ref):
        with self._lock:
            inc = self.state["incidents"].get(ref)
            if inc and not inc.get("resolved_at") and not inc.get("acked_at"):
                inc["acked_at"] = time.time()
                return True
            return False

    def resolve_incident(self, ref):
        """Resolve e devolve uma cópia (None se não havia nada aberto)."""
        with self._lock:
            inc = self.state["incidents"].get(ref)
            if inc and not inc.get("resolved_at"):
                inc["resolved_at"] = time.time()
                return dict(inc)
            return None

    def active_incidents(self):
        """Abertos + silenciados (não resolvidos), cópias sob lock."""
        with self._lock:
            return {r: dict(i) for r, i in self.state["incidents"].items()
                    if not i.get("resolved_at")}

    def incidents_view(self, echo_schedule_s=None):
        """Para a UI: ativos (críticos primeiro, mais novos primeiro) + resolvidos 24h."""
        now = time.time()
        with self._lock:
            # poda de resolvidos antigos (o histórico guarda o evento)
            for r in [r for r, i in self.state["incidents"].items()
                      if i.get("resolved_at") and now - i["resolved_at"] > RESOLVED_KEEP_S]:
                del self.state["incidents"][r]
            items = [dict(i) for i in self.state["incidents"].values()]
        out = []
        for i in items:
            i["status"] = ("resolved" if i.get("resolved_at")
                           else "acked" if i.get("acked_at") else "open")
            i["next_echo_at"] = None
            if i["status"] == "open" and i["severity"] == "critical" and echo_schedule_s:
                i["next_echo_at"] = i.get("last_fire", now) + echo_schedule_s(i.get("echoes_done", 0))
            if i["status"] == "resolved" and now - i["resolved_at"] > 24 * 3600:
                continue
            out.append(i)
        rank = {"open": 0, "acked": 1, "resolved": 2}
        out.sort(key=lambda i: (rank[i["status"]], -INCIDENT_SEV_RANK.get(i["severity"], 0),
                                -(i.get("resolved_at") or i["opened_at"])))
        return out

    # ── fontes / dead-man ──────────────────────────────────

    def touch_source(self, name, type_, interval_s=None, count=True):
        with self._lock:
            src = self.state["sources"].setdefault(name, {"events_today": 0, "interval_s": None})
            src["last_seen"] = time.time()
            src["last_type"] = type_
            if count:
                src["events_today"] = src.get("events_today", 0) + 1
            if interval_s:
                src["interval_s"] = interval_s

    def sources(self):
        with self._lock:
            return {n: dict(s) for n, s in self.state["sources"].items()}

    # ── rejeições ──────────────────────────────────────────

    def add_reject(self, status, reason, field, source):
        with self._lock:
            rj = self.state.setdefault("rejected", {"today": 0, "last": None})
            rj["today"] = rj.get("today", 0) + 1
            rj["last"] = {"ts": time.time(), "status": status, "reason": reason,
                          "field": field, "source": source}

    # ── kpi slots ──────────────────────────────────────────

    def update_kpi_slot(self, metric, value, delta_pct=None, delta_window=None,
                        target_pct=None, unit=None, clear_delta=False, source=None):
        """Retorna True se o VALOR mudou (só mudança entra no histórico)."""
        with self._lock:
            slot = self.state["kpi_slots"].setdefault(metric, {})
            changed = slot.get("value") != value
            slot.update({"value": value, "source": source})
            if changed and isinstance(value, (int, float)) and not isinstance(value, bool):
                # últimos 28 valores distintos → mini-gráfico no painel/web
                hist = slot.setdefault("hist", [])
                hist.append(value)
                del hist[:-28]
            if clear_delta:
                # produtor disse "sem delta" — v2 deixava o último grudado
                # (+0,9% "MOM" que era contra o ciclo de 5 min anterior)
                slot.pop("delta_pct", None)
                slot.pop("delta_window", None)
            elif delta_pct is not None:
                slot["delta_pct"] = delta_pct
            if delta_window:
                slot["delta_window"] = delta_window
            if target_pct is not None:
                slot["target_pct"] = target_pct
            if unit:
                slot["unit"] = unit
            slot["ts"] = time.time()
            return changed

    # ── digest / silêncio ──────────────────────────────────

    def digest_cfg(self):
        """Cena do repouso: slides + style (v3.1) — cfgs antigos (só metrics)
        viram slides padrão na leitura."""
        from . import scene as _scene
        import copy
        with self._lock:
            cfg = copy.deepcopy(self.state.get("digest_cfg") or dict(DEFAULT_DIGEST))
        metrics = list(cfg.get("metrics") or DEFAULT_DIGEST["metrics"])
        slides = cfg.get("slides") or _scene.default_slides(metrics)
        style = dict(_scene.DEFAULT_STYLE)
        style.update(cfg.get("style") or {})
        return {"metrics": [x["metric"] for x in slides if x["kind"] == "metric"],
                "max_age_h": cfg.get("max_age_h", DEFAULT_DIGEST["max_age_h"]),
                "slides": slides, "style": style}

    def set_digest_cfg(self, metrics, max_age_h):
        """Legado (só a lista de métricas): preserva relógio/HOJE/textos/estilo."""
        from . import scene as _scene
        cur = self.digest_cfg()
        keep = [x for x in cur["slides"] if x["kind"] != "metric"] or \
            [x for x in _scene.default_slides(()) if x["kind"] != "metric"]
        sl = keep + [{"id": f"m-{m}", "kind": "metric", "metric": m, "spark": m == "mrr"}
                     for m in metrics]
        self.set_scene({"slides": sl, "style": cur["style"], "max_age_h": max_age_h})

    def set_scene(self, sc):
        with self._lock:
            self.state["digest_cfg"] = {
                "metrics": [x["metric"] for x in sc["slides"] if x["kind"] == "metric"],
                "max_age_h": sc["max_age_h"], "slides": sc["slides"], "style": sc["style"]}

    # ── biblioteca de cenas + agenda (v3.4) ─────────────────

    def library(self):
        import copy
        with self._lock:
            return copy.deepcopy(self.state.get("scene_library") or {})

    def save_library_scene(self, name, sc):
        with self._lock:
            self.state.setdefault("scene_library", {})[name] = {"scene": sc, "updated_at": time.time()}

    def delete_library_scene(self, name):
        with self._lock:
            lib = self.state.setdefault("scene_library", {})
            if name not in lib:
                return False
            del lib[name]
            self.state["schedule"] = [e for e in self.state.get("schedule", []) if e["scene"] != name]
            if self.state.get("incident_scene") == name:
                self.state["incident_scene"] = None
            return True

    def set_schedule(self, entries, incident_scene):
        with self._lock:
            self.state["schedule"] = entries
            self.state["incident_scene"] = incident_scene

    def all_scenes(self):
        """Padrão + biblioteca (metas/marcos olham todas)."""
        out = [self.digest_cfg()]
        out += [v["scene"] for v in self.library().values()]
        return out

    def set_quiet_until(self, ts):
        with self._lock:
            self.state["quiet_until"] = ts

    # ── reminders ──────────────────────────────────────────

    def set_next_reminder(self, rem):
        """rem=None limpa; só substitui se for mais cedo (ou o atual expirou)."""
        with self._lock:
            cur = self.state["next_reminder"]
            now = time.time()
            if rem is None:
                self.state["next_reminder"] = None
            elif cur is None or rem["when"] < cur["when"] or now > cur["when"] + 300 \
                    or cur is rem:
                self.state["next_reminder"] = rem

    def get_next_reminder(self):
        return self.state.get("next_reminder")

    # ── caps ───────────────────────────────────────────────

    def set_caps(self, caps):
        with self._lock:
            self.state["caps"] = list(caps)
