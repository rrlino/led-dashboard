"""Webhooks de monitores → envelopes `alert` do contrato (spec §1).

Até out/2026 100% dos eventos do painel vinham do poller do sensor: nenhum
monitor real (CloudWatch, workers…) chegava aqui — o
"alarme" do painel só existia em teste. Estes adaptadores traduzem os formatos
que esses sistemas já sabem mandar, sem código novo do lado deles:

- generic       {system, headline|title, severity, ref|id, status, detail}
- alertmanager  Prometheus Alertmanager / Grafana unified alerting
- sns           AWS SNS (CloudWatch alarm) — apenas notificações

Funções puras: recebem dicts, devolvem lista de envelopes (validados depois
pelo contract.validate como qualquer outro evento).
"""

import json
import re

_SEV = {
    "critical": "critical", "crit": "critical", "page": "critical", "p0": "critical",
    "p1": "critical", "error": "critical", "alarm": "critical", "high": "critical",
    "warn": "warn", "warning": "warn", "p2": "warn", "medium": "warn",
    "info": "info", "low": "info", "none": "info",
}
_RESOLVED = {"resolved", "ok", "closed", "recovered", "normal"}


def _sev(value, default="critical"):
    return _SEV.get(str(value or "").strip().lower(), default)


def _system(value, fallback="ALERTA"):
    s = re.sub(r"[^A-Za-z0-9_-]+", "", str(value or "")).upper()
    return (s or fallback)[:8]


def _clip(text, n):
    t = re.sub(r"\s+", " ", str(text or "")).strip()
    return t[:n]  # painel só tem ASCII: corte seco, sem reticências unicode


def _envelope(source, system, headline, severity, ref, resolved, detail=""):
    p = {"severity": severity, "system": system,
         "headline": _clip(headline, 24) or system, "ref": _clip(ref, 32)}
    if detail:
        p["detail"] = _clip(detail, 120)
    if resolved:
        p["resolved"] = True
    return {"type": "alert", "source": source, "payload": p}


def from_generic(body, defaults=None):
    d = defaults or {}
    items = body if isinstance(body, list) else [body]
    out = []
    for b in items:
        if not isinstance(b, dict):
            continue
        system = _system(b.get("system") or b.get("service") or d.get("system"))
        headline = b.get("headline") or b.get("title") or b.get("summary") or b.get("message") or system
        ref = b.get("ref") or b.get("id") or f"{system.lower()}:{_clip(headline, 20)}"
        resolved = bool(b.get("resolved")) or str(b.get("status", "")).lower() in _RESOLVED
        out.append(_envelope("hook:generic", system, headline,
                             _sev(b.get("severity"), d.get("severity", "critical")),
                             ref, resolved, b.get("detail") or b.get("description") or ""))
    return out


def from_alertmanager(body, defaults=None):
    d = defaults or {}
    out = []
    for a in body.get("alerts") or []:
        labels = a.get("labels") or {}
        ann = a.get("annotations") or {}
        name = labels.get("alertname") or ann.get("summary") or "alerta"
        system = _system(labels.get("system") or labels.get("service") or labels.get("job")
                         or d.get("system") or name)
        ref = "am:" + (a.get("fingerprint") or name)
        out.append(_envelope("hook:alertmanager", system, ann.get("summary") or name,
                             _sev(labels.get("severity"), d.get("severity", "critical")),
                             ref, str(a.get("status", body.get("status", ""))).lower() == "resolved",
                             ann.get("description") or ""))
    return out


def sns_kind(body):
    """'confirm' | 'notification' | None."""
    t = (body or {}).get("Type")
    if t == "SubscriptionConfirmation":
        return "confirm"
    if t == "Notification":
        return "notification"
    return None


def sns_confirm_url(body):
    """Só confirma assinaturas que apontam para a própria AWS (anti-SSRF)."""
    url = str((body or {}).get("SubscribeURL") or "")
    if re.match(r"^https://sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?/", url):
        return url
    return None


def from_sns(body, defaults=None):
    d = defaults or {}
    msg = body.get("Message") or ""
    try:
        cw = json.loads(msg)
    except (TypeError, ValueError):
        cw = None
    if isinstance(cw, dict) and "AlarmName" in cw:
        name = cw["AlarmName"]
        state = str(cw.get("NewStateValue", "")).upper()
        if state == "INSUFFICIENT_DATA":
            return []  # sem dado não é incidente (evita alarme fantasma no deploy)
        system = _system(d.get("system") or re.split(r"[-_. ]", name)[0])
        return [_envelope("hook:sns", system, cw.get("AlarmDescription") or name,
                          _sev(d.get("severity"), "critical"), "cw:" + name,
                          state == "OK", cw.get("NewStateReason") or "")]
    # SNS "cru" (cron + aws sns publish): Subject vira headline
    subject = body.get("Subject") or "SNS"
    return [_envelope("hook:sns", _system(d.get("system") or subject.split()[0]), subject,
                      _sev(d.get("severity"), "critical"),
                      "sns:" + _clip(body.get("TopicArn", "").split(":")[-1] + ":" + subject, 28),
                      False, msg)]
