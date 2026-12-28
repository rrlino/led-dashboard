"""Contrato de conteúdo — POST /api/v1/event (spec §1).

Validação fail-fast: envelope inválido → 400; campo de payload inválido → 422
{field, reason}. Evento nunca é descartado silenciosamente (caller loga).
Prioridade é DERIVADA (caller não escolhe): urgent em type≠alert é rebaixado.
"""

import re
import time

EVENT_TYPES = {"payment", "customer", "refund", "alert", "kpi", "reminder", "milestone", "flash"}
SOURCES = {"poller", "sensor", "manual", "lambda", "cli", "web", "wrapper"}
# webhooks entram como "hook:<origem>" (hook:sns, hook:alertmanager, hook:generic)
HOOK_PREFIX = "hook:"
SEVERITIES = {"critical", "warn", "info"}
REMINDER_KINDS = {"call", "meeting", "flight", "meds", "custom"}
KPI_UNITS = {"currency", "count", "pct"}
DELTA_WINDOWS = {"mom", "wow", "dod", "target", "mtd"}


class ContractError(Exception):
    def __init__(self, status, reason, field=None):
        super().__init__(reason)
        self.status = status
        self.reason = reason
        self.field = field


class Event:
    __slots__ = ("type", "source", "occurred_at", "idempotency_key", "payload", "log_id")

    def __init__(self, type_, source, occurred_at, idempotency_key, payload, log_id=None):
        self.type = type_
        self.source = source
        self.occurred_at = occurred_at
        self.idempotency_key = idempotency_key
        self.payload = payload
        # id da entrada no histórico — o engine carimba shown_at/latência
        # quando o painel de fato mostra o evento
        self.log_id = log_id

    @property
    def priority(self):
        """P0 = preempta tudo · P1 = preempta digest · P2 = nunca interrompe."""
        if self.type == "alert":
            if self.payload.get("severity") == "critical":
                return "P0"
            if self.payload.get("severity") == "warn":
                return "P1"
            return "P2"
        if self.type in ("payment", "customer", "refund", "milestone", "resolved", "summary"):
            return "P1"  # resolved/summary: cartões sintéticos do engine
        if self.type == "reminder":
            return "P1" if self.payload.get("urgent") else "P2"
        return "P2"  # kpi, flash, alert:info

    def merge_key(self):
        """Chave de coalescing na pending (mesmo type funde na janela merge_ms)."""
        return self.type


def _tname(types_):
    names = {int: "integer", float: "number", str: "string", bool: "boolean", dict: "object"}
    ts = types_ if isinstance(types_, tuple) else (types_,)
    return "number" if set(ts) == {int, float} else " | ".join(names.get(t, t.__name__) for t in ts)


def _require(payload, field, types_, max_len=None, label=None):
    label = label or field
    v = payload.get(field)
    if v is None:
        raise ContractError(422, f"missing required field '{field}'", label)
    if types_ is not None and not isinstance(v, types_):
        raise ContractError(422, f"'{field}' must be {_tname(types_)}", label)
    if isinstance(v, str):
        v = v.strip()
        if not v:
            raise ContractError(422, f"'{field}' empty", label)
        if max_len and len(v) > max_len:
            raise ContractError(422, f"'{field}' > {max_len} chars", label)
    return v


def _require_number(payload, field, min_, max_):
    """Número com faixa — rejeita bool (isinstance(True, int) é True!)."""
    v = _require(payload, field, (int, float))
    if isinstance(v, bool):
        raise ContractError(422, f"'{field}' must be a number, not bool", field)
    v = float(v)
    if v != v or v in (float("inf"), float("-inf")):
        raise ContractError(422, f"'{field}' must be finite", field)
    if not (min_ <= v <= max_):
        raise ContractError(422, f"'{field}' out of range [{min_}, {max_}]", field)
    return v


def _optional(payload, field, types_=None, max_len=None, choices=None):
    v = payload.get(field)
    if v is None:
        return None
    if types_ is not None and not isinstance(v, types_):
        raise ContractError(422, f"'{field}' must be {_tname(types_)}", field)
    if isinstance(v, str):
        v = v.strip()
        if max_len and len(v) > max_len:
            raise ContractError(422, f"'{field}' > {max_len} chars", field)
        if choices and v not in choices:
            raise ContractError(422, f"'{field}' must be one of {sorted(choices)}", field)
    return v


def validate(envelope):
    """dict cru → Event validado. Levanta ContractError(400/422)."""
    if not isinstance(envelope, dict):
        raise ContractError(400, "body must be a JSON object")

    type_ = _require(envelope, "type", str, max_len=20)
    if type_ not in EVENT_TYPES:
        raise ContractError(422, f"unknown type '{type_}'", "type")

    source = envelope.get("source", "manual")
    if not isinstance(source, str) or not (
            source in SOURCES or (source.startswith(HOOK_PREFIX) and 5 < len(source) <= 32)):
        raise ContractError(422, f"unknown source '{source}'", "source")

    now = time.time()
    occurred_at = envelope.get("occurred_at") or now
    if isinstance(occurred_at, bool) or not isinstance(occurred_at, (int, float)):
        raise ContractError(422, "'occurred_at' must be unix seconds", "occurred_at")
    # relógio do produtor adiantado não pode gerar latência negativa
    occurred_at = min(float(occurred_at), now)

    key = _optional(envelope, "idempotency_key", str, max_len=128)

    payload = envelope.get("payload")
    if not isinstance(payload, dict):
        raise ContractError(422, "'payload' must be an object", "payload")

    p = dict(payload)

    if type_ == "payment":
        p["amount_minor"] = int(_require_number(p, "amount_minor", -10**12, 10**12))
        cur = _optional(p, "currency", str, max_len=3) or "BRL"
        p["currency"] = cur
        _optional(p, "customer", str, max_len=64)
        _optional(p, "method", str, max_len=16)
        goal = _optional(p, "day_goal_minor", int)
        if goal is not None:
            p["day_goal_minor"] = goal
    elif type_ == "customer":
        _require(p, "name", str, max_len=64)
        _optional(p, "plan", str, max_len=16)
        _optional(p, "prefix", str, max_len=8)
    elif type_ == "refund":
        p["amount_minor"] = int(_require_number(p, "amount_minor", -10**12, 10**12))
        _optional(p, "customer", str, max_len=64)
        _optional(p, "reason", str, max_len=40)
    elif type_ == "alert":
        sev = _require(p, "severity", str)
        if sev not in SEVERITIES:
            raise ContractError(422, "severity must be critical|warn|info", "severity")
        _require(p, "system", str, max_len=8)
        _require(p, "headline", str, max_len=24)
        _optional(p, "detail", str, max_len=120)
        _optional(p, "ref", str, max_len=32)
        _optional(p, "resolved", bool)
        _optional(p, "downtime_min", int)
        if p.get("resolved") and not p.get("ref"):
            raise ContractError(422, "'ref' required to resolve", "ref")
    elif type_ == "kpi":
        metric = _require(p, "metric", str, max_len=24)
        if not re.fullmatch(r"[a-z0-9_]+", metric):
            # 13/10: `example kpi --value 349` criou a métrica "--value"
            raise ContractError(422, "'metric' must match [a-z0-9_]+", "metric")
        p["value"] = _require_number(p, "value", -10**15, 10**15)
        unit = _optional(p, "unit", str, choices=KPI_UNITS) or "count"
        p["unit"] = unit
        d = _optional(p, "delta_pct", (int, float))
        if d is not None and not isinstance(d, bool):
            p["delta_pct"] = float(d)
        elif "delta_pct" in p:
            p["delta_pct"] = None  # null explícito = "sem delta": apaga o anterior
        _optional(p, "delta_window", str, choices=DELTA_WINDOWS)
        tp = _optional(p, "target_pct", (int, float))
        if tp is not None:
            if not (0 <= tp <= 100):
                raise ContractError(422, "'target_pct' must be 0-100", "target_pct")
            p["target_pct"] = float(tp)
        _optional(p, "hold", bool)
        _optional(p, "rebase", bool)   # produtor trocou o MÉTODO: re-ancora metas sem comemorar
    elif type_ == "reminder":
        kind = _require(p, "kind", str)
        if kind not in REMINDER_KINDS:
            raise ContractError(422, "kind must be call|meeting|flight|meds|custom", "kind")
        _require(p, "text", str, max_len=40)
        when = _require_number(p, "when", time.time() - 86400, time.time() + 30 * 86400)
        p["when"] = when
        _optional(p, "urgent", bool)
    elif type_ == "milestone":
        _require(p, "label", str, max_len=10)
        _optional(p, "value", (int, float))
        _optional(p, "sparkle", bool)
    elif type_ == "flash":
        _require(p, "text", str, max_len=60)

    return Event(type_, source, occurred_at, key, p)
