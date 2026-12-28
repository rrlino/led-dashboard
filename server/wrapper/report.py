"""Relatório da semana do painel.

Lê o histórico vivo (state.log/kpi_log) + o arquivo diário
(data/history/<dia>.json), deduplica por id e resume a janela pedida:
dinheiro anunciado, clientes, latência fato→painel, incidentes (abertos,
resolvidos, MTTR, ainda abertos), produtores mudos, marcos, rejeições e a
variação dos KPIs. Função pura sobre listas → testável sem Pi.
"""

import json
import time
from pathlib import Path


def _pct(sorted_vals, p):
    if not sorted_vals:
        return None
    return sorted_vals[min(len(sorted_vals) - 1, int(round(p * (len(sorted_vals) - 1))))]


def gather(state, data_dir, since):
    """Entradas de log (eventos + kpi) desde `since`, sem duplicar."""
    seen, events, kpis, rejected = set(), [], [], 0
    hist = Path(data_dir) / "history"
    days = []
    if hist.exists():
        for f in sorted(hist.glob("*.json")):
            try:
                day_ts = time.mktime(time.strptime(f.stem, "%Y-%m-%d"))
            except ValueError:
                continue
            if day_ts + 86400 < since:
                continue
            try:
                doc = json.loads(f.read_text())
            except (OSError, ValueError):
                continue
            # só arquivo do formato v3 (com "totals"): os anteriores misturam
            # o eco de cliente de 13/10 (52× o mesmo) e o MRR da fórmula velha
            if "totals" in doc:
                days.append(doc)
    sources = [d.get("log", []) for d in days] + [state.get("log", []), state.get("kpi_log", [])]
    for d in days:
        rejected += (d.get("rejected") or {}).get("today", 0) or 0
    rejected += (state.get("rejected") or {}).get("today", 0) or 0
    for log in sources:
        for e in log:
            if e.get("id") in seen or e.get("ts", 0) < since:
                continue
            seen.add(e.get("id"))
            (kpis if e.get("type") == "kpi" else events).append(e)
    events.sort(key=lambda e: e["ts"])
    kpis.sort(key=lambda e: e["ts"])
    return events, kpis, rejected


def build(state, data_dir, days=7, now=None):
    now = now or time.time()
    since = now - days * 86400
    events, kpis, rejected = gather(state, data_dir, since)

    pays = [e for e in events if e["type"] == "payment"]
    money = sum(int((e.get("payload") or {}).get("amount_minor") or 0) for e in pays)
    per_day = {}
    for e in pays:
        d = time.strftime("%Y-%m-%d", time.localtime(e["ts"]))
        per_day[d] = per_day.get(d, 0) + int((e.get("payload") or {}).get("amount_minor") or 0)
    best = max(per_day.items(), key=lambda kv: kv[1]) if per_day else None
    custs, names = [], set()
    for e in events:  # um cliente conta uma vez, mesmo se reanunciado
        if e["type"] == "customer":
            nm = (e.get("payload") or {}).get("name") or e.get("summary")
            if nm not in names:
                names.add(nm)
                custs.append(e)

    lat = sorted(e["latency_s"] for e in events
                 if e.get("latency_s") is not None and e.get("source") != "wrapper")
    slow = [e for e in events if (e.get("latency_s") or 0) > 300 and e.get("source") != "wrapper"]

    # incidentes: abertura = alerta com plano alarm/announce/pending; fechamento = "resolved"
    opened, closed = {}, {}
    for e in events:
        if e["type"] != "alert" or not e.get("ref"):
            continue
        if e.get("plan") == "resolved" or "[resolvido]" in (e.get("summary") or ""):
            closed.setdefault(e["ref"], []).append(e["ts"])
        elif e.get("plan") in ("alarm", "announce", "pending", "collect", "noop", "digest"):
            opened.setdefault(e["ref"], []).append(e)
    incidents, mttr = [], []
    for ref, opens in opened.items():
        first = opens[0]
        end = next((t for t in closed.get(ref, []) if t >= first["ts"]), None)
        dur = (end - first["ts"]) if end else None
        if dur is not None:
            mttr.append(dur)
        incidents.append({"ref": ref, "severity": first.get("severity"),
                          "summary": first.get("summary"), "opened_at": first["ts"],
                          "duration_s": dur, "times": len(opens)})
    sev_count = {}
    for i in incidents:
        sev_count[i["severity"] or "?"] = sev_count.get(i["severity"] or "?", 0) + 1
    still_open = [dict(ref=r, **{k: v for k, v in i.items() if k in ("system", "severity", "headline", "opened_at")})
                  for r, i in (state.get("incidents") or {}).items() if not i.get("resolved_at")
                  and i.get("severity") != "info"]

    kpi_delta = {}
    for e in kpis:
        p = e.get("payload") or {}
        m, v = p.get("metric"), p.get("value")
        if not m or isinstance(v, bool) or not isinstance(v, (int, float)):
            continue
        k = kpi_delta.setdefault(m, {"first": v, "last": v, "unit": p.get("unit")})
        k["last"] = v

    return {
        "period": {"since": since, "until": now, "days": days},
        "money": {"payments": len(pays), "received_minor": money,
                  "best_day": {"day": best[0], "received_minor": best[1]} if best else None},
        "customers": {"n": len(custs), "names": [e.get("summary") for e in custs[-5:]]},
        "latency": {"n": len(lat), "p50_s": _pct(lat, 0.5), "p95_s": _pct(lat, 0.95),
                    "max_s": lat[-1] if lat else None, "slow_over_5min": len(slow)},
        "incidents": {"opened": len(incidents), "by_severity": sev_count,
                      "mttr_s": sorted(mttr)[len(mttr) // 2] if mttr else None,
                      "longest": sorted((i for i in incidents if i["duration_s"]),
                                        key=lambda i: -i["duration_s"])[:3],
                      "still_open": still_open,
                      "silent_producers": sum(1 for i in incidents if i["ref"].startswith("mudo:"))},
        "milestones": [e.get("summary") for e in events if e["type"] == "milestone"],
        "rejected": rejected,
        "kpis": kpi_delta,
    }
