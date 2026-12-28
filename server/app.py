"""LED Matrix Control API — Flask server for Pi 5 Interstate 75W.

HTTP layer only: routes, queue, worker. Hardware lives in the `led` package,
imported in-process (the worker must drive the Pico with low latency — no IPC).
Run with `python -m server` from the project root, or pass `--mock` to swap the
real Display for MockDisplay (smoke-test off-Pi).
"""

import argparse
import base64
import collections
import io
import json
import logging
import os
import re
import threading
import time

from pathlib import Path

from flask import Flask, request, jsonify, send_from_directory, Response
from werkzeug.utils import secure_filename
from PIL import Image

VERSION = "0.3.0"
SERVER_START_TS = time.time()

from led import (
    HOST,
    PORT,
    MATRIX_WIDTH,
    MATRIX_HEIGHT,
    DEFAULT_BRIGHTNESS,
    DEFAULT_DURATION,
    DEFAULT_INTERVAL,
    ANIMATION_MODES,
    COLOR_PRESETS,
    DEFAULT_SCROLL_SPEED,
    TEXT_EFFECTS,
    Renderer,
    Display,
    MockDisplay,
    PICO_TEXT_FX,
    QueueManager,
)

# ── Logging Setup ─────────────────────────────────────────


class LogBuffer(logging.Handler):
    """In-memory ring buffer of recent log records for /api/logs."""

    # Werkzeug request lines we don't care about — they spam every poll.
    # /api/v1/* não casava com "/api/status": o journal tinha 7480 linhas de
    # /api/v1/render e 863 de /api/v1/status em 3 dias (sem nenhum sinal útil).
    _SILENT_ROUTES = ("/api/status", "/api/logs", "/api/preview", "/api/v1/status",
                      "/api/v1/logs", "/api/v1/preview", "/api/v1/render", "/api/v1/now",
                      "/api/v1/ops", "/api/v1/history", "/api/v1/events", "/healthz")

    def __init__(self, capacity=300):
        super().__init__()
        self._records = collections.deque(maxlen=capacity)
        self._lock = threading.Lock()
        self._next_seq = 1

    def _is_status_poll(self, record):
        if record.name != "werkzeug":
            return False
        msg = record.getMessage()
        return any(route in msg for route in self._SILENT_ROUTES)

    def emit(self, record):
        if self._is_status_poll(record):
            return
        line = self.format(record)
        with self._lock:
            entry = {
                "seq": self._next_seq,
                "ts": record.created,
                "level": record.levelname,
                "name": record.name,
                "msg": line,
            }
            self._next_seq += 1
            self._records.append(entry)

    def tail(self, since_seq=0, limit=200):
        with self._lock:
            out = [r for r in self._records if r["seq"] > since_seq]
        return out[-limit:]


_LOG_FORMAT = "%(asctime)s [%(name)s] %(levelname)s: %(message)s"
_LOG_DATEFMT = "%H:%M:%S"

logging.basicConfig(level=logging.INFO, format=_LOG_FORMAT, datefmt=_LOG_DATEFMT)
log_buffer = LogBuffer(capacity=300)
log_buffer.setFormatter(logging.Formatter(_LOG_FORMAT, datefmt=_LOG_DATEFMT))
logging.getLogger().addHandler(log_buffer)

# Mute werkzeug request lines for status/log polling — keeps the journal readable.
# We still capture them via the ring buffer's filter, but they never hit stderr.
class _MuteStatusPolls(logging.Filter):
    _PATHS = LogBuffer._SILENT_ROUTES
    def filter(self, record):
        if record.name != "werkzeug":
            return True
        msg = record.getMessage()
        return not any(p in msg for p in self._PATHS)


logging.getLogger("werkzeug").addFilter(_MuteStatusPolls())

logger = logging.getLogger("led-dashboard")

# PROJECT_DIR is the repo root (one level up from server/). Resolving absolute
# keeps images/ + frontend/dist/ findable after the file move out of repo root.
PROJECT_DIR = Path(__file__).resolve().parent.parent
# Built Vite/React UI (npm run build in frontend/). The single source of truth
# for the dashboard UI since Phase 3 (legacy vanilla retired).
FRONTEND_DIST = PROJECT_DIR / "frontend" / "dist"

# Simulate by default. Only the CLI with --device should select a serial port.
_USE_MOCK = not os.environ.get("LED_DEVICE")

# No Flask static_folder — Phase 3 retired the vanilla UI. The React build is
# served explicitly from FRONTEND_DIST via the routes below. Passing
# static_folder=None disables Flask's default /static/<path> rule (which would
# otherwise shadow nothing but also return wrong 404s on retired asset paths).
app = Flask(__name__, static_folder=None)
app.config.update(MAX_CONTENT_LENGTH=8 * 1024 * 1024, TRUSTED_HOSTS=["127.0.0.1", "localhost", "[::1]"])
renderer = Renderer()
display = MockDisplay() if _USE_MOCK else Display()
queue = QueueManager()

# ── Wrapper (STAGE-CURATOR) ───────────────────────────────
from server.wrapper import Engine, WrapperStore
from server.wrapper.contract import validate as _validate_event, ContractError

_store = WrapperStore("data/simulator/events.json" if _USE_MOCK else "data/panel/events.json")
if not _store.path.exists():
    from server.wrapper.scene import scene
    starter = json.loads((PROJECT_DIR / "examples" / "desk.json").read_text())
    _store.set_scene(scene(starter, _store.digest_cfg()))
    _store.save(force=True)
from server.wrapper import guest

engine = Engine(display, _store, guest_mode=os.environ.get("LED_GUEST") == "1")
if engine.guest_mode and _store.library().get(guest.NAME, {}).get("scene") != guest.home_scene():
    _store.save_library_scene(guest.NAME, guest.home_scene())
    _store.save(force=True)


@app.before_request
def guest_access():
    if request.method not in {"GET", "HEAD", "OPTIONS"} and request.headers.get("Sec-Fetch-Site") == "cross-site":
        return jsonify({"error": "Cross-site requests are disabled"}), 403
    if not engine.guest_mode:
        return None
    if request.endpoint == "healthz":
        return None
    if request.method == "POST" and request.endpoint in {
        "api_v1_event", "api_v1_heartbeat", "api_v1_hooks"
    }:
        return None
    if request.method in {"GET", "HEAD"}:
        if request.path == "/":
            return Response("<!doctype html><html lang=pt><meta charset=utf-8>"
                            "<meta name=viewport content='width=device-width,initial-scale=1'>"
                            "<title>Pixel Lounge</title><main><h1>Pixel Lounge</h1>"
                            "<p>Modo visita ativo. Veja os recados no painel.</p>"
                            "</main></html>", mimetype="text/html")
        if request.path == "/api/v1/now":
            return jsonify(engine.now())
        if request.path == "/api/v1/status":
            return jsonify({"display": {"push_count": display.push_count,
                                        "animating": display.is_animating}})
    return jsonify({"error": "modo visita"}), 403


@app.after_request
def add_cors_and_envelope(resp):
    """CORS for LAN callers + {ok,data,error} envelope for /api/v1/* JSON.

    Legacy /api/* routes keep returning raw JSON for back-compat.
    Binary responses (PNG previews) pass through unchanged.
    """
    if engine.guest_mode:
        resp.headers["Cache-Control"] = "no-store"
        if request.endpoint in {"api_v1_event", "api_v1_hooks"} and resp.status_code < 400:
            resp = jsonify({"accepted": True})
            resp.headers["Cache-Control"] = "no-store"
    # CORS removido (review #15): a UI é same-origin (servida daqui) e o
    # wildcard * permitia drive-by cross-origin numa API sem auth na LAN.
    # Dev cross-origin: use o proxy do vite.

    # v1 envelope (JSON only) — OpenAPI spec is exempt; Swagger UI needs it raw.
    if (
        request.path.startswith("/api/v1/")
        and resp.mimetype == "application/json"
        and request.path != "/api/v1/openapi.json"
    ):
        try:
            data = resp.get_json(silent=True)
            if resp.status_code >= 400:
                envelope = {
                    "ok": False,
                    "error": (data or {}).get("error", "error"),
                    "status": resp.status_code,
                }
            else:
                envelope = {"ok": True, "data": data}
            resp.set_data(json.dumps(envelope))
        except Exception:
            pass
    return resp


def _summarize(item):
    """Short, human-readable summary of a QueueItem for logging."""
    d = item.data or {}
    t = item.item_type
    if t == "text":
        bits = [repr(d.get("text", ""))[:40]]
        if d.get("effect"):
            bits.append(f"fx={d['effect']}")
        if d.get("scroll"):
            bits.append("scroll")
        return f"text {' '.join(bits)}"
    if t == "image":
        src = d.get("source") or d.get("file") or d.get("url") or "?"
        if isinstance(src, Image.Image):
            src = f"PIL<{src.size[0]}x{src.size[1]}>"
        return f"image {str(src)[:60]}"
    if t == "kpi":
        return f"kpi {d.get('label', '?')}={d.get('value', '?')}"
    if t == "mode":
        return f"mode {d.get('mode', '?')}"
    if t == "emoji":
        return f"emoji {d.get('emoji', 'random')}"
    if t == "clear":
        return "clear"
    return t

# ── Display Worker Thread ─────────────────────────────────


def display_worker():
    """Read queue → dispatch to display.

    Item types that loop on the Pi (text effects, scrolling text) are kept
    alive via `loop_state`; tickers below render one frame per iteration.

    Item types that loop on the Pico (mode items, text+bg_mode) are started
    via display.start_animation() and run autonomously on the RP2040; this
    thread just idles until the next queue item arrives.
    """
    logger.info("Display worker started")
    loop_state = None  # {"kind": "fx"|"scroll", ...fields...}

    while True:
        try:
            item = queue.pop()
            if item is not None:
                logger.info(f"Display #{item.id} → {_summarize(item)}")
                display.stop_animation()           # interrupt any Pico animation
                loop_state = _dispatch(item)       # may return a Pi-side loop state

            if loop_state is None:
                # Tight idle poll — items get picked up within ~50ms.
                time.sleep(0.05)
                continue

            if loop_state["kind"] == "fx":
                _tick_fx(loop_state)
                if loop_state.get("done"):
                    loop_state = None
                else:
                    time.sleep(0.5)
            elif loop_state["kind"] == "scroll":
                _tick_scroll(loop_state)
                time.sleep(0.05)
            elif loop_state["kind"] == "kpi_wall_scroll":
                _tick_kpi_wall_scroll(loop_state)
                time.sleep(0.05)

        except Exception as e:
            logger.error(f"Display worker error: {e}", exc_info=True)
            time.sleep(1)


def _dispatch(item):
    """Handle a single queue item. Returns a Pi-loop state dict or None."""
    data = item.data
    t = item.item_type

    if t == "clear":
        if not display.clear():
            logger.warning(f"Push failed for #{item.id} (clear): {display.last_error}")
        return None

    if t == "text":
        bg_mode = data.get("bg_mode")
        effect = data.get("effect")
        # Text + animation background (Pico-side animation with text overlay)
        if bg_mode and bg_mode in ANIMATION_MODES and not effect and not data.get("scroll"):
            overlay = renderer.render_text_overlay(
                text=data.get("text", ""),
                color=data.get("color"),
            )
            display.start_animation(
                mode=bg_mode,
                speed=data.get("bg_speed", 0.05),
                brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
                overlay_rgba=overlay,
            )
            return None
        if effect and effect in TEXT_EFFECTS:
            # All text effects now run natively on the Pico via PICO_TEXT_FX
            # (no per-frame 12KB USB push, no 4096-pixel Python loop). The
            # Pi-side _tick_fx loop below is dead code kept for back-compat
            # in case someone adds a new effect that hasn't been ported yet.
            if effect in PICO_TEXT_FX:
                color = data.get("color") or [255, 255, 255]
                display.start_text_fx(
                    effect=effect,
                    text=data.get("text", ""),
                    color=color,
                    brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
                )
                return None
            return {
                "kind": "fx",
                "text": data.get("text", ""),
                "effect": effect,
                "color": data.get("color"),
                "bg_color": data.get("bg_color"),
                "brightness": data.get("brightness", DEFAULT_BRIGHTNESS),
                "frame": 0,
            }
        if data.get("scroll"):
            # Scrolling text runs natively on the Pico, same path as other
            # ported effects. Eliminates the per-frame 12KB cp + pixel loop
            # that was causing the 3-flash artifact on each step.
            display.start_text_fx(
                effect="scroll",
                text=data.get("text", ""),
                color=data.get("color") or [255, 255, 255],
                brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
            )
            return None
        # fit_mode decides what happens to text that doesn't fit at the
        # requested scale. "auto" (default): biggest size that fits, else
        # scroll. "static": shrink-until-fit, clip if too long (legacy). "scroll":
        # force scroll regardless. scroll:true is a back-compat alias for
        # fit_mode:"scroll".
        fit_mode = data.get("fit_mode", "auto")
        text = data.get("text", "")
        color = data.get("color") or [255, 255, 255]
        scale = data.get("scale", 1)
        brightness = data.get("brightness", DEFAULT_BRIGHTNESS)

        if fit_mode == "scroll":
            display.start_text_fx(effect="scroll", text=text, color=color, brightness=brightness)
            return None
        if fit_mode != "static":
            # auto: measure once, pick the strategy
            layout = renderer.compute_text_layout(text, scale=scale)
            if layout["strategy"] == "scroll":
                display.start_text_fx(effect="scroll", text=text, color=color, brightness=brightness)
                return None
        img = renderer.render_text(
            text=text,
            color=data.get("color"),
            bg_color=data.get("bg_color"),
            scale=scale,
            brightness=brightness,
        )
        if not display.push_image(img):
            logger.warning(f"Push failed for #{item.id} (text): {display.last_error}")
        return None

    if t == "kpi":
        img = renderer.render_kpi(
            label=data.get("label", "KPI"),
            value=data.get("value", ""),
            subtitle=data.get("subtitle", ""),
            color=data.get("color", "green"),
            bar_pct=data.get("bar_pct"),
            brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
        )
        if not display.push_image(img):
            logger.warning(f"Push failed for #{item.id} (kpi): {display.last_error}")
        return None

    if t == "kpi_wall":
        # Two big numbers (top-left, bottom-right) over an animation bg.
        top = data.get("top", "")
        bottom = data.get("bottom", "")
        top_color = data.get("top_color", "green")
        bottom_color = data.get("bottom_color", "green")
        bg_mode = data.get("bg_mode", "matrix")
        bg_speed = data.get("bg_speed", 0.05)
        brightness = data.get("brightness", DEFAULT_BRIGHTNESS)

        # The top line is the hero metric — always static (clips if oversized
        # by design). The bottom line is context: fit_mode decides whether it
        # shrinks+clips ("static") or marquee-scrolls ("auto"/"scroll") when it
        # doesn't fit at any font size ≥ min_font.
        fit_mode = data.get("fit_mode", "auto")
        bottom_layout = renderer.compute_overlay_fit(bottom) if bottom else {"strategy": "static"}

        if fit_mode == "scroll" or (fit_mode != "static" and bottom_layout["strategy"] == "scroll"):
            # Pi-side render loop: top stays static, bottom scrolls. Drops to
            # ~Pi-side fps (vs Pico-native) only when the bottom overflows.
            return {
                "kind": "kpi_wall_scroll",
                "top": top, "bottom": bottom,
                "top_color": top_color, "bottom_color": bottom_color,
                "bg_mode": bg_mode, "bg_speed": bg_speed,
                "brightness": brightness, "frame": 0,
            }

        # Static overlay + Pico-side animation (current path).
        overlay = renderer.render_kpi_overlay(
            top=top, bottom=bottom,
            top_color=top_color, bottom_color=bottom_color,
        )
        display.start_animation(
            mode=bg_mode, speed=bg_speed,
            brightness=brightness, overlay_rgba=overlay,
        )
        return None

    if t == "kpi_clock":
        # KPI with a flashing timestamp in the middle. Rendered NATIVELY on
        # the Pico (animator.run_kpi_clock) — the Pi sends layout config +
        # time baseline ONCE, then just pumps 1-frame triggers. The Pico
        # reads its own clock each frame and draws everything in MicroPython,
        # so there's no per-frame USB framebuffer push (the cause of the
        # 'whole-panel flash' artifact with the previous push_image path).
        color = data.get("color", "green")
        if isinstance(color, str) and color in COLOR_PRESETS:
            rgb = list(COLOR_PRESETS[color]["text"])
        elif isinstance(color, (list, tuple)) and len(color) >= 3:
            rgb = list(color[:3])
        else:
            rgb = [0, 255, 70]

        display.start_kpi_clock(
            label=data.get("label", "KPI"),
            value=str(data.get("value", "")),
            amount=str(data.get("amount", data.get("subtitle", ""))),
            color=rgb,
            bar_pct=data.get("bar_pct"),
            brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
        )
        return None

    if t == "dual_status":
        # Two big numbers (MRR top, customer count bottom) with a flashing
        # timestamp between them. Same Pico-native path as kpi_clock.
        def _resolve_color(c, default):
            if isinstance(c, str) and c in COLOR_PRESETS:
                return list(COLOR_PRESETS[c]["text"])
            if isinstance(c, (list, tuple)) and len(c) >= 3:
                return list(c[:3])
            return default

        rgb = _resolve_color(data.get("color", "green"), [0, 255, 70])
        count_rgb = _resolve_color(data.get("count_color", "orange"), [255, 165, 0])

        display.start_dual_status(
            mrr=str(data.get("mrr", data.get("value", ""))),
            count=str(data.get("count", data.get("subtitle", ""))),
            color=rgb,
            count_color=count_rgb,
            brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
        )
        return None

    if t == "qr":
        # quadro já calibrado ao orçamento de corrente TOTAL (led/qr.py)
        if not display.push_image(data["image"], cap=False):
            logger.warning(f"Push failed for #{item.id} (qr): {display.last_error}")
        return None

    if t == "image":
        source = data.get("source") or data.get("file") or data.get("url", "")
        try:
            img = renderer.render_image(
                image_source=source,
                brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
            )
        except Exception as e:
            logger.error(f"Render failed for #{item.id} image src={source!r}: {e}")
            return None
        if not display.push_image(img):
            logger.warning(f"Push failed for #{item.id} (image): {display.last_error}")
        return None

    if t == "emoji":
        img = renderer.render_emoji(
            emoji=data.get("emoji"),
            bg_color=data.get("bg_color"),
            brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
        )
        if not display.push_image(img):
            logger.warning(f"Push failed for #{item.id} (emoji): {display.last_error}")
        return None

    if t == "mode":
        display.start_animation(
            mode=data.get("mode", "rainbow"),
            speed=data.get("speed", 0.05),
            brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
            overlay_rgba=None,
        )
        return None

    return None


def _tick_fx(state):
    img, done = renderer.render_text_effect(
        effect=state["effect"],
        text=state["text"],
        frame=state["frame"],
        color=state["color"],
        bg_color=state["bg_color"],
        brightness=state["brightness"],
    )
    if not display.push_image(img):
        logger.warning(f"Push failed (fx {state['effect']} frame {state['frame']}): {display.last_error}")
    state["frame"] += 1
    if done:
        state["done"] = True


def _tick_scroll(state):
    img = renderer.render_scrolling_text(
        text=state["text"],
        color=state["color"],
        bg_color=state["bg_color"],
        offset=state["offset"],
        brightness=state["brightness"],
    )
    if not display.push_image(img):
        logger.warning(f"Push failed (scroll offset={state['offset']}): {display.last_error}")
    text_width = renderer.get_text_width(state["text"])
    state["offset"] -= DEFAULT_SCROLL_SPEED
    if state["offset"] < -text_width:
        state["offset"] = MATRIX_WIDTH


def _tick_kpi_wall_scroll(state):
    """Pi-side KPI wall frame: static top + scrolling bottom over animated bg.

    Drops to Pi-side render fps (vs Pico-native) because the bg animation frame
    is rendered per-tick here. Only runs when the bottom line overflowed the
    static fit range — the common case stays on the Pico overlay path.
    """
    img = renderer.render_kpi_wall_scroll_frame(
        top=state["top"],
        bottom=state["bottom"],
        top_color=state["top_color"],
        bottom_color=state["bottom_color"],
        bg_mode=state["bg_mode"],
        bg_speed=state["bg_speed"],
        brightness=state["brightness"],
        frame=state["frame"],
    )
    if not display.push_image(img):
        logger.warning(f"Push failed (kpi_wall_scroll frame {state['frame']}): {display.last_error}")
    state["frame"] += 1


def _tick_kpi_clock(state):
    """Deprecated: kpi_clock now runs natively on the Pico via
    display.start_kpi_clock(). This stub is kept as a no-op in case a
    stale loop_state reaches it (it will just end immediately)."""
    state["done"] = True


# Wrapper engine substitui o display_worker como dono único do OutputSlot.
# Os tickers Pi-side do legado continuam vivos — agora orquestrados pelo PIN.
engine.register_pin_machinery(_dispatch, _tick_fx, _tick_scroll, _tick_kpi_wall_scroll)
engine.attach_queue(queue)


def _pin_legacy(item_type, data, duration):
    """Endpoint legado → PIN do engine. Callers não mudam uma linha (spec §3.5).

    kpi_clock com duration:0 (board always-on do cron do Twin) vira evento kpi
    sintético no digest — mata o tug-of-war de dois escritores.
    """
    if item_type == "kpi_clock" and not duration:
        label = (data.get("label") or "KPI")[:10]
        metric = re.sub(r"[^a-z0-9_]+", "_", label.lower()).strip("_")[:24] or "kpi"
        from server.wrapper.contract import Event
        engine.submit(Event("kpi", "legacy", time.time(), None, {
            "metric": metric, "value": str(data.get("value", ""))[:10], "unit": "count",
        }))
        return 0
    item = queue.make_item(item_type, data, duration)
    engine.pin(item, duration_s=duration or None, sticky=not duration,
               summarize=f"{item_type} {str(data)[:40]}")
    return item.id


# ── API Endpoints ─────────────────────────────────────────


@app.route("/api/text", methods=["POST"])
def api_text():
    """Display text on the LED matrix."""
    data = request.get_json(force=True)
    text = data.get("text")

    if not text:
        return jsonify({"error": "Missing 'text' field"}), 400

    effect = data.get("effect")
    if effect and effect not in TEXT_EFFECTS:
        return jsonify({"error": f"Unknown effect: {effect}. Available: {TEXT_EFFECTS}"}), 400

    # Matrix-as-effect is redundant with the matrix bg_mode (text overlaid on
    # the on-Pico Matrix rain) and runs the slow per-frame USB path. Redirect.
    bg_mode = data.get("bg_mode")
    if effect == "matrix" and not bg_mode:
        effect = None
        bg_mode = "matrix"
    if bg_mode and bg_mode not in ANIMATION_MODES:
        return jsonify({"error": f"Unknown bg_mode: {bg_mode}. Available: {ANIMATION_MODES}"}), 400

    fit_mode = data.get("fit_mode", "auto")
    if fit_mode not in ("auto", "static", "scroll"):
        return jsonify({"error": f"Unknown fit_mode: {fit_mode}. One of: auto, static, scroll"}), 400

    item_id = _pin_legacy(
        item_type="text",
        data={
            "text": text,
            "color": data.get("color"),
            "bg_color": data.get("bg_color"),
            "scale": data.get("scale", 1),
            "scroll": data.get("scroll", False),
            "effect": effect,
            "bg_mode": bg_mode,
            "bg_speed": data.get("bg_speed", 0.05),
            "fit_mode": fit_mode,
            "brightness": data.get("brightness", DEFAULT_BRIGHTNESS),
        },
        duration=data.get("duration", DEFAULT_DURATION),
    )
    return jsonify({"status": "queued", "id": item_id, "text": text, "effect": effect, "bg_mode": bg_mode})


@app.route("/api/qr", methods=["POST"])
def api_qr():
    """QR module-exact no painel (restaurado: a rota de 12/10 se perdeu num
    deploy; só o led/qr.py tinha sobrevivido, fora do git, no Pi).

    Escala inteira por módulo + quiet zone + branco dentro do orçamento de
    corrente do quadro inteiro (QR branco a 255 derrubou o Pi em 12/10)."""
    from led.qr import build_qr_frame, self_check
    data = request.get_json(force=True, silent=True) or {}
    text = str(data.get("text") or "").strip()
    if not text:
        return jsonify({"error": "'text' required"}), 400
    if len(text) > 300:
        return jsonify({"error": "texto longo demais para um QR de 64 px"}), 422
    try:
        img, meta = build_qr_frame(text, ec=data.get("ec", "M"))
    except ValueError as e:
        return jsonify({"error": str(e)}), 422
    verified = self_check(img, text)
    if verified is False:
        return jsonify({"error": "o QR gerado não decodifica — encurte o texto"}), 422
    meta["verified"] = verified
    try:
        duration = int(data.get("duration", 60))
    except (TypeError, ValueError):
        duration = 60
    item_id = _pin_legacy(item_type="qr", data={"image": img, "meta": meta}, duration=duration)
    return jsonify({"status": "queued", "id": item_id, "qr": meta})


@app.route("/api/image", methods=["POST"])
def api_image():
    """Display an image on the LED matrix.

    Accepts: Gallery filename or base64-encoded image data.
    """
    data = request.get_json(force=True)
    source = None

    if data.get("file"):
        # review #14: file restrito à galeria images/ — sem leitura arbitrária
        # do filesystem.
        try:
            candidate = (PROJECT_DIR / "images" / data["file"]).resolve()
            candidate.relative_to((PROJECT_DIR / "images").resolve())
            source = str(candidate)
        except (ValueError, OSError):
            return jsonify({"error": "file must be a name inside images/"}), 400
    elif data.get("base64"):
        try:
            img_bytes = base64.b64decode(data["base64"])
            source = Image.open(io.BytesIO(img_bytes))
        except Exception as e:
            return jsonify({"error": f"Invalid base64 image: {e}"}), 400
    else:
        return jsonify({"error": "Provide 'file' or 'base64'"}), 400

    item_id = _pin_legacy(
        item_type="image",
        data={
            "source": source,
            "brightness": data.get("brightness", DEFAULT_BRIGHTNESS),
        },
        duration=data.get("duration", DEFAULT_DURATION),
    )
    return jsonify({"status": "queued", "id": item_id})


_ALLOWED_IMAGE_EXT = {".png", ".jpg", ".jpeg", ".gif"}
_MAX_UPLOAD_BYTES = 8 * 1024 * 1024  # 8 MB — panel is 64×64, anything bigger is wasteful


@app.route("/api/v1/image/upload", methods=["POST"])
def api_v1_image_upload():
    """Persist an uploaded image to images/ so it can be re-sent by filename.

    Multipart form: field name `file`. Validates extension, MIME magic bytes,
    and PIL can open it. Returns the canonical filename (which may have been
    sanitized by secure_filename).
    """
    if "file" not in request.files:
        return jsonify({"error": "Missing 'file' part"}), 400
    f = request.files["file"]
    if not f.filename:
        return jsonify({"error": "Empty filename"}), 400

    # Stream into a size-capped buffer; PIL verifies it's a real image.
    f.stream.seek(0, 2)
    size = f.stream.tell()
    f.stream.seek(0)
    if size > _MAX_UPLOAD_BYTES:
        return jsonify({"error": f"File too large ({size}B > {_MAX_UPLOAD_BYTES}B)"}), 400

    raw_ext = "." + f.filename.rsplit(".", 1)[-1].lower() if "." in f.filename else ""
    if raw_ext not in _ALLOWED_IMAGE_EXT:
        return jsonify({"error": f"Extension {raw_ext!r} not allowed: {sorted(_ALLOWED_IMAGE_EXT)}"}), 400

    try:
        f.stream.seek(0)
        img = Image.open(f.stream)
        img.verify()  # raises if not a real image
    except Exception as e:
        return jsonify({"error": f"Not a valid image: {e}"}), 400

    # De-conflict: if the filename exists, append a short hash suffix.
    base = secure_filename(Path(f.filename).stem) or "image"
    dest = PROJECT_DIR / "images" / f"{base}{raw_ext}"
    if dest.exists():
        import hashlib as _h
        suffix = _h.sha1(f"{f.filename}{time.time()}".encode()).hexdigest()[:6]
        dest = PROJECT_DIR / "images" / f"{base}-{suffix}{raw_ext}"

    f.stream.seek(0)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with open(dest, "wb") as out:
        out.write(f.stream.read())

    logger.info(f"Uploaded image saved: {dest.name} ({size}B)")
    return jsonify({"status": "uploaded", "filename": dest.name, "size": size})


@app.route("/api/kpi", methods=["POST"])
def api_kpi():
    """Display a KPI card on the LED matrix."""
    data = request.get_json(force=True)

    label = data.get("label", "KPI")
    value = data.get("value")
    if not value:
        return jsonify({"error": "Missing 'value' field"}), 400

    color = data.get("color", "green")
    if isinstance(color, str) and color not in COLOR_PRESETS:
        return jsonify({"error": f"Unknown color preset: {color}. Available: {list(COLOR_PRESETS.keys())}"}), 400

    item_id = _pin_legacy(
        item_type="kpi",
        data={
            "label": label,
            "value": str(value),
            "subtitle": data.get("subtitle", ""),
            "color": color,
            "bar_pct": data.get("bar_pct"),
            "brightness": data.get("brightness", DEFAULT_BRIGHTNESS),
        },
        duration=data.get("duration", DEFAULT_DURATION),
    )
    return jsonify({"status": "queued", "id": item_id, "label": label, "value": value})


@app.route("/api/kpi_wall", methods=["POST"])
def api_kpi_wall():
    """KPI wall: animated background (default matrix rain) with two big numbers
    overlaid — top-left and bottom-right. Ideal for showing e.g. customer count
    and MRR at a glance."""
    data = request.get_json(force=True)

    top = (data.get("top") or "").strip()
    bottom = (data.get("bottom") or "").strip()
    if not top and not bottom:
        return jsonify({"error": "Provide at least one of 'top' or 'bottom'"}), 400

    bg_mode = data.get("bg_mode", "matrix")
    if bg_mode not in ANIMATION_MODES:
        return jsonify({"error": f"Unknown bg_mode: {bg_mode}. Available: {ANIMATION_MODES}"}), 400

    fit_mode = data.get("fit_mode", "auto")
    if fit_mode not in ("auto", "static", "scroll"):
        return jsonify({"error": f"Unknown fit_mode: {fit_mode}. One of: auto, static, scroll"}), 400

    item_id = _pin_legacy(
        item_type="kpi_wall",
        data={
            "top": top,
            "bottom": bottom,
            "top_color": data.get("top_color", "green"),
            "bottom_color": data.get("bottom_color", "green"),
            "bg_mode": bg_mode,
            "bg_speed": data.get("bg_speed", 0.05),
            "fit_mode": fit_mode,
            "brightness": data.get("brightness", DEFAULT_BRIGHTNESS),
        },
        duration=data.get("duration", DEFAULT_DURATION),
    )
    return jsonify({"status": "queued", "id": item_id, "bg_mode": bg_mode})


@app.route("/api/kpi_clock", methods=["POST"])
def api_kpi_clock():
    """KPI card with a flashing clock in the middle.

    Same field names as /api/kpi (label, value, subtitle, color, bar_pct,
    brightness, duration), plus 'amount' as an alias for subtitle. Renders:
      - label at top
      - big value (top-anchored)
      - flashing dd/MM/yyyy-HH:mm:ss in the middle (~1 Hz blink)
      - amount/subtitle at bottom
      - optional progress bar
    """
    data = request.get_json(force=True)

    value = data.get("value")
    if value is None or value == "":
        return jsonify({"error": "Missing 'value' field"}), 400

    color = data.get("color", "green")
    if isinstance(color, str) and color not in COLOR_PRESETS:
        return jsonify({"error": f"Unknown color: {color}. Available: {list(COLOR_PRESETS.keys())}"}), 400

    item_id = _pin_legacy(
        item_type="kpi_clock",
        data={
            "label": data.get("label", "KPI"),
            "value": str(value),
            "amount": str(data.get("amount", data.get("subtitle", ""))),
            "color": color,
            "bar_pct": data.get("bar_pct"),
            "brightness": data.get("brightness", DEFAULT_BRIGHTNESS),
        },
        duration=data.get("duration", DEFAULT_DURATION),
    )
    return jsonify({"status": "queued", "id": item_id, "label": data.get("label", "KPI")})


@app.route("/api/dual_status", methods=["POST"])
def api_dual_status():
    """Duplo status panel — two big numbers with a flashing timestamp.

    Layout (64×64, no separators):
      - MRR (top, bold, rows 0–23, color)
      - flashing dd/MM/yyyy + HH:mm:ss (rows 26–33 / 35–42, ~1 Hz pulse)
      - customer count (bottom, bold, rows 44–63, count_color)

    No label, no bar — just two big bold numbers + a ticking clock. Same
    Pico-native path as /api/kpi_clock (no per-frame USB push).

    Body:
      {"mrr": "28k", "count": "150", "color": "green",
       "count_color": "orange", "duration": 60}
      (value/subtitle accepted as aliases for mrr/count)
    """
    data = request.get_json(force=True)

    mrr = data.get("mrr", data.get("value"))
    count = data.get("count", data.get("subtitle", ""))
    if mrr is None or mrr == "":
        return jsonify({"error": "Missing 'mrr' (or 'value') field"}), 400

    color = data.get("color", "green")
    if isinstance(color, str) and color not in COLOR_PRESETS:
        return jsonify({"error": f"Unknown color: {color}. Available: {list(COLOR_PRESETS.keys())}"}), 400

    count_color = data.get("count_color", "orange")
    if isinstance(count_color, str) and count_color not in COLOR_PRESETS:
        return jsonify({"error": f"Unknown count_color: {count_color}. Available: {list(COLOR_PRESETS.keys())}"}), 400

    item_id = _pin_legacy(
        item_type="dual_status",
        data={
            "mrr": str(mrr),
            "count": str(count),
            "color": color,
            "count_color": count_color,
            "brightness": data.get("brightness", DEFAULT_BRIGHTNESS),
        },
        duration=data.get("duration", DEFAULT_DURATION),
    )
    return jsonify({"status": "queued", "id": item_id, "mrr": str(mrr), "count": str(count)})


@app.route("/api/mode", methods=["POST"])
def api_mode():
    """Run an animation mode on the LED matrix."""
    data = request.get_json(force=True)
    mode = data.get("mode")

    if not mode:
        return jsonify({"error": "Missing 'mode' field"}), 400
    if mode not in ANIMATION_MODES:
        return jsonify({"error": f"Unknown mode: {mode}. Available: {ANIMATION_MODES}"}), 400

    item_id = _pin_legacy(
        item_type="mode",
        data={
            "mode": mode,
            "speed": data.get("speed", 0.05),
            "brightness": data.get("brightness", DEFAULT_BRIGHTNESS),
        },
        duration=data.get("duration", DEFAULT_DURATION),
    )
    return jsonify({"status": "queued", "id": item_id, "mode": mode})


@app.route("/api/queue", methods=["POST"])
def api_queue():
    """Queue multiple items as a slideshow."""
    data = request.get_json(force=True)
    items = data.get("items")

    if not items or not isinstance(items, list):
        return jsonify({"error": "Missing or empty 'items' list"}), 400

    interval = data.get("interval", DEFAULT_INTERVAL)
    if type(interval) not in (float, int) or not 0 < interval <= 86400:
        return jsonify({"error": "Invalid slide interval"}), 400
    slideshow_items = []
    for i, entry in enumerate(items):
        if not isinstance(entry, dict) or not isinstance(entry.get("data", {}), dict):
            return jsonify({"error": f"Invalid slide {i}"}), 400
        # The studio nests fields in data. API clients may use a flat object.
        item = {**entry.get("data", {}), **entry}
        item.pop("data", None)
        if item.get("type") not in ("text", "kpi", "image", "mode", "emoji"):
            return jsonify({"error": f"Invalid type in slide {i}"}), 400
        duration = item.get("duration", interval)
        if type(duration) not in (float, int) or not 0 < duration <= 86400:
            return jsonify({"error": f"Invalid duration in slide {i}"}), 400
        if item["type"] == "mode" and item.get("mode") not in ANIMATION_MODES:
            return jsonify({"error": f"Invalid animation in slide {i}"}), 400
        if item["type"] == "image":
            name = item.get("file")
            if not isinstance(name, str) or "source" in item or "url" in item:
                return jsonify({"error": "Use a gallery filename"}), 400
            path = (PROJECT_DIR / "images" / name).resolve()
            if path.parent != (PROJECT_DIR / "images").resolve() or not path.is_file():
                return jsonify({"error": "Image missing from gallery"}), 400
            item["file"] = str(path)

        slideshow_items.append(item)

    loop = data.get("loop", True)

    queue.set_slideshow(
        items=slideshow_items,
        interval=interval,
        loop=loop,
    )
    total_s = None if loop else sum(i.get("duration", interval) for i in slideshow_items)
    engine.pin_slideshow(total_s=total_s, loop=loop)
    return jsonify({
        "status": "slideshow_started",
        "item_count": len(slideshow_items),
        "interval": interval,
        "loop": loop,
    })


@app.route("/api/emoji", methods=["POST"])
def api_emoji():
    """Display a random emoji (or a specific one) on the LED matrix."""
    data = request.get_json(force=True, silent=True) or {}

    item_id = _pin_legacy(
        item_type="emoji",
        data={
            "emoji": data.get("emoji"),
            "bg_color": data.get("bg_color"),
            "brightness": data.get("brightness", DEFAULT_BRIGHTNESS),
        },
        duration=data.get("duration", DEFAULT_DURATION),
    )
    emoji = data.get("emoji", "random")
    return jsonify({"status": "queued", "id": item_id, "emoji": emoji})


@app.route("/api/clear", methods=["POST"])
def api_clear():
    """Clear the display and stop all animations → PIN blackout sticky."""
    queue.clear()
    engine.pin_blackout()
    return jsonify({"status": "cleared"})


@app.route("/api/status", methods=["GET"])
def api_status():
    """Get current display status — queue + display metrics + wrapper."""
    status = queue.get_status()
    status["display"] = display.status_dict()
    status["wrapper"] = engine.status()
    return jsonify(status)


@app.route("/api/logs", methods=["GET"])
def api_logs():
    """Return recent log entries. Pass ?since=<seq> to get only new ones."""
    try:
        since = int(request.args.get("since", "0"))
    except ValueError:
        since = 0
    try:
        limit = int(request.args.get("limit", "200"))
    except ValueError:
        limit = 200
    entries = log_buffer.tail(since_seq=since, limit=limit)
    last_seq = entries[-1]["seq"] if entries else since
    return jsonify({"entries": entries, "last_seq": last_seq})


@app.route("/api/preview", methods=["GET"])
def api_preview():
    """PNG of the last frame pushed to the panel (8x upscaled, nearest-neighbor)."""
    png = display.preview_png_bytes(scale=8)
    resp = Response(png, mimetype="image/png")
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.route("/api/reset", methods=["POST"])
def api_reset():
    """Soft-reset the Pico — clears cached _c, next push re-inits."""
    ok = display.reset_pico()
    return jsonify({"status": "reset" if ok else "failed", "error": display.last_error})


@app.route("/api/stop", methods=["POST"])
def api_stop():
    """Non-destructive stop: halt the running animation, keep the last frame.

    Unlike /api/clear (which blanks the panel), this leaves whatever was last
    rendered visible. Useful when you've found a state you like.
    """
    was_animating = display.is_animating
    display.stop_animation()
    queue.clear()
    engine.pin_blackout()
    return jsonify({"status": "stopped", "was_animating": was_animating})


# ── Static UI & Image Gallery ─────────────────────────────


# SPA routing (Phase 3 retired the legacy vanilla UI):
#   /                → frontend/dist (single source of truth)
#   /assets/<path>   → frontend/dist/assets (Vite hashed bundles)
#   /<path>          → SPA fallback (client-side router); 404 JSON for any
#                      /api/, /images/, /assets/ prefix so the OpenAPI
#                      contract is unchanged.
@app.route("/")
def index():
    if not (FRONTEND_DIST / "index.html").is_file():
        return jsonify({
            "ok": False,
            "error": "frontend/dist not built. Run `npm run build` in frontend/.",
        }), 503
    return send_from_directory(FRONTEND_DIST, "index.html")


@app.route("/assets/<path:filename>")
def serve_frontend_asset(filename):
    return send_from_directory(FRONTEND_DIST / "assets", filename)


@app.route("/<path:route>")
def spa_catch_all(route):
    """SPA fallback: serve index.html for unknown client-side routes.

    Never intercepts /api/, /images/, /assets/ — those are either explicitly
    defined elsewhere or should 404 cleanly. Anything else (client-side routes
    like /kpi-wall, deep-linked URLs) gets the SPA shell.
    """
    if route.startswith(("api/", "images/", "assets/", "static/", "legacy/")):
        # static/ + legacy/ are retired (Phase 3) — don't masquerade as SPA routes.
        return jsonify({"error": f"Not found: /{route}"}), 404
    candidate = FRONTEND_DIST / route
    if route and candidate.is_file():
        return send_from_directory(FRONTEND_DIST, route)
    if (FRONTEND_DIST / "index.html").is_file():
        return send_from_directory(FRONTEND_DIST, "index.html")
    return jsonify({"ok": False, "error": "frontend/dist not built"}), 503


@app.route("/api/images", methods=["GET"])
def api_images():
    """List available gallery images."""
    images_dir = PROJECT_DIR / "images"
    images = sorted(
        f.name for f in images_dir.iterdir()
        if f.suffix.lower() in {".png", ".jpg", ".jpeg", ".gif"}
    )
    return jsonify({"images": images})


@app.route("/images/<path:filename>")
def serve_image(filename):
    return send_from_directory(PROJECT_DIR / "images", filename)


# ── Demo Mode ─────────────────────────────────────────────

# Demo sequence: cycles through all features
# Intervals are generous to account for ~3s push time
DEMO_SEQUENCE = [
    {"type": "text", "text": "HELLO", "color": [90, 180, 255], "effect": "zoom"},
    {"type": "image", "file": "images/rocket.png"},
    {"type": "text", "text": "BUILD", "color": [160, 255, 170], "bg_mode": "matrix"},
    {"type": "image", "file": "images/sprout.png"},
    {"type": "image", "file": "images/sunrise.png"},
]

# Default demo interval — long enough that items are visible after the ~3s push
DEMO_INTERVAL = 10


def start_demo():
    """Push the full demo sequence as a looping slideshow."""
    items = [dict(item) for item in DEMO_SEQUENCE]
    queue.set_slideshow(items=items, interval=DEMO_INTERVAL, loop=True)
    engine.pin_slideshow(total_s=None, loop=True)
    logger.info("Demo mode started — cycling through all features")


@app.route("/api/demo", methods=["POST"])
def api_demo():
    """Start the built-in demo slideshow."""
    data = request.get_json(force=True, silent=True) or {}
    loop = data.get("loop", True)
    interval = data.get("interval", DEMO_INTERVAL)
    items = [dict(item) for item in DEMO_SEQUENCE]
    queue.set_slideshow(items=items, interval=interval, loop=loop)
    return jsonify({
        "status": "demo_started",
        "item_count": len(items),
        "interval": interval,
        "loop": loop,
    })


# ── v1 namespace + health + render + docs ────────────────


@app.route("/healthz", methods=["GET"])
def healthz():
    """Server uptime and selected display mode."""
    try:  # deploy.sh grava o commit: todo deploy mapeia 1 SHA
        sha = (PROJECT_DIR / "DEPLOYED_SHA").read_text().strip()
    except OSError:
        sha = None
    return jsonify({
        "ok": True,
        "version": VERSION,
        "mode": "simulator" if _USE_MOCK else "usb",
        "sha": sha,
        "uptime_s": int(time.time() - SERVER_START_TS),
        "matrix": f"{MATRIX_WIDTH}x{MATRIX_HEIGHT}",
    })


@app.route("/api/v1/event", methods=["POST"])
def api_v1_event():
    """Wrapper STAGE-CURATOR — ingresso único de eventos (spec §1).

    Caller manda FATO estruturado; o painel formata e decide quando mostrar.
    Best-effort: 200 nunca depende do painel estar online.
    """
    data = request.get_json(force=True, silent=True)
    try:
        event = _validate_event(data or {})
    except ContractError as e:
        return _reject(e, data)
    plan = engine.submit(event)
    return jsonify(plan)


def _reject(e, data):
    """400/422 nunca mais some calado: log com motivo + contador na UI
    (14/10: 243 rejeições num dia, nenhuma visível)."""
    src = (data or {}).get("source", "?") if isinstance(data, dict) else "?"
    logger.warning(f"evento rejeitado {e.status} [{src}] {e.field}: {e.reason} "
                   f"body={json.dumps(data, ensure_ascii=False)[:200]}")
    _store.add_reject(e.status, e.reason, e.field, str(src)[:32])
    return jsonify({"error": e.reason, "field": e.field}), e.status


@app.route("/api/v1/now", methods=["GET"])
def api_v1_now():
    """O que o painel físico mostra agora — params idênticos aos do Pico."""
    return jsonify(engine.now())


@app.route("/api/v1/ops", methods=["GET"])
def api_v1_ops():
    """Home de operação: incidentes, fontes, latência, rejeições, fila, digest."""
    return jsonify({**engine.ops(), "simulated": _USE_MOCK})


@app.route("/api/v1/incidents/ack", methods=["POST"])
def api_v1_incident_ack():
    data = request.get_json(force=True, silent=True) or {}
    return jsonify({"acked": engine.ack(ref=data.get("ref"), all_alerts=bool(data.get("all")))})


@app.route("/api/v1/incidents/resolve", methods=["POST"])
def api_v1_incident_resolve():
    data = request.get_json(force=True, silent=True) or {}
    if not data.get("ref"):
        return jsonify({"error": "'ref' required", "field": "ref"}), 422
    return jsonify({"resolved": engine.resolve(str(data["ref"]))})


@app.route("/api/v1/quiet", methods=["POST"])
def api_v1_quiet():
    """Modo silêncio (reunião/call): P1 segurado, P0 continua alarmando."""
    data = request.get_json(force=True, silent=True) or {}
    try:
        minutes = max(0, min(12 * 60, int(data.get("minutes", 0))))
    except (TypeError, ValueError):
        return jsonify({"error": "'minutes' must be int", "field": "minutes"}), 422
    return jsonify({"quiet_until": engine.set_quiet(minutes)})


@app.route("/api/v1/digest/config", methods=["GET", "POST"])
def api_v1_digest_config():
    """Cena do repouso (Estúdio): slides (ordem da roda) + style (camada,
    transição, tempos). Aceita também o formato antigo {metrics, max_age_h}."""
    from server.wrapper import scene as _scene
    if request.method == "POST":
        data = request.get_json(force=True, silent=True) or {}
        try:
            if "slides" in data or "style" in data:
                _store.set_scene(_scene.scene(data, _store.digest_cfg()))
            else:
                metrics = data.get("metrics")
                if not isinstance(metrics, list) or not all(isinstance(m, str) and m for m in metrics):
                    return jsonify({"error": "'metrics' must be a list of names", "field": "metrics"}), 422
                max_age_h = max(1, min(72, int(data.get("max_age_h", 6))))
                _store.set_digest_cfg([m[:24] for m in metrics][:6], max_age_h)
        except _scene.SceneError as e:
            return jsonify({"error": e.reason, "field": e.field}), 422
        except (TypeError, ValueError):
            return jsonify({"error": "invalid digest config"}), 422
        _store.save(force=True)
        engine._digest_until = 0  # repouso re-montado no próximo tick
    return jsonify(engine.ops()["digest"])


def _scene_from_body(data):
    from server.wrapper import scene as _scene
    return _scene.scene(data, _store.digest_cfg())


@app.route("/api/v1/digest/preview", methods=["POST"])
def api_v1_digest_preview():
    """Rascunho do Estúdio → cfg exato do Pico (com dados ao vivo), sem aplicar."""
    from server.wrapper import scene as _scene
    data = request.get_json(force=True, silent=True) or {}
    try:
        sc = _scene_from_body(data)
    except _scene.SceneError as e:
        return jsonify({"error": e.reason, "field": e.field}), 422
    cfg = engine.preview_digest(sc)
    warnings = []
    shown = {x.get("label") for x in cfg["slots"]}
    for sl in sc["slides"]:
        if sl["kind"] == "metric" and engine.ops_label(sl["metric"]) not in shown:
            warnings.append(f"{sl['metric']}: sem valor recente — fica fora da roda")
        if sl["kind"] == "today" and "HOJE" not in shown:
            warnings.append("HOJE só aparece depois do 1º pagamento do dia")
    return jsonify({"cfg": cfg, "warnings": warnings})


@app.route("/api/v1/scene/show", methods=["POST"])
def api_v1_scene_show():
    """Mostra a cena AGORA por N s (depois volta à roda salva)."""
    from server.wrapper import scene as _scene
    data = request.get_json(force=True, silent=True) or {}
    try:
        sc = _scene_from_body(data)
        seconds = max(5, min(600, int(data.get("seconds", 30))))
    except _scene.SceneError as e:
        return jsonify({"error": e.reason, "field": e.field}), 422
    except (TypeError, ValueError):
        return jsonify({"error": "'seconds' must be int", "field": "seconds"}), 422
    return jsonify({"until": engine.pin_scene(sc, seconds)})


@app.route("/api/v1/scenes", methods=["GET"])
def api_v1_scenes():
    """Biblioteca de cenas + agenda + cena ativa (v3.4)."""
    return jsonify(engine.scenes_view())


@app.route("/api/v1/scenes/save", methods=["POST"])
def api_v1_scenes_save():
    from server.wrapper import scene as _scene
    data = request.get_json(force=True, silent=True) or {}
    try:
        name = _scene.scene_name(data.get("name"))
        if name == _scene.DEFAULT_NAME:
            _store.set_scene(_scene.scene(data, _store.digest_cfg()))
        else:
            base = (_store.library().get(name) or {}).get("scene") or _store.digest_cfg()
            _store.save_library_scene(name, _scene.scene(data, base))
    except _scene.SceneError as e:
        return jsonify({"error": e.reason, "field": e.field}), 422
    _store.save(force=True)
    engine._digest_until = 0
    return jsonify(engine.scenes_view())


@app.route("/api/v1/scenes/delete", methods=["POST"])
def api_v1_scenes_delete():
    data = request.get_json(force=True, silent=True) or {}
    if not _store.delete_library_scene(str(data.get("name") or "")):
        return jsonify({"error": "cena não existe", "field": "name"}), 404
    _store.save(force=True)
    engine._digest_until = 0
    return jsonify(engine.scenes_view())


@app.route("/api/v1/schedule", methods=["POST"])
def api_v1_schedule():
    from server.wrapper import scene as _scene
    data = request.get_json(force=True, silent=True) or {}
    names = set(_store.library())
    try:
        entries = _scene.schedule(data.get("entries", []), names)
        inc = data.get("incident_scene") or None
        if inc is not None and inc not in names:
            raise _scene.SceneError("incident_scene", f"cena '{inc}' não existe")
    except _scene.SceneError as e:
        return jsonify({"error": e.reason, "field": e.field}), 422
    _store.set_schedule(entries, inc)
    _store.save(force=True)
    engine._digest_until = 0
    return jsonify(engine.scenes_view())


@app.route("/api/v1/report", methods=["GET"])
def api_v1_report():
    """Resumo dos últimos N dias (relatório semanal do Worker)."""
    from server.wrapper import report as _report
    try:
        days = max(1, min(31, int(request.args.get("days", "7"))))
    except ValueError:
        days = 7
    return jsonify(_report.build(_store.state, _store.path.parent, days))


@app.route("/api/v1/test/payment", methods=["POST"])
def api_v1_test_payment():
    """Mostra um pagamento de TESTE no painel (só tela: não soma no dia, não
    entra no histórico) — para ver a abertura escolhida na parede."""
    from server.wrapper import scene as _scene
    from server.wrapper.contract import Event
    data = request.get_json(force=True, silent=True) or {}
    herald = data.get("herald")
    if herald is not None and herald not in _scene.PAYMENT_HERALDS:
        return jsonify({"error": "abertura desconhecida", "field": "herald"}), 422
    payload = {"amount_minor": 14000, "customer": "Teste do Painel", "currency": "BRL"}
    if herald:
        payload["_herald"] = herald
    plan = engine.submit(Event("payment", "web", time.time(), None, payload), replay=True)
    return jsonify(plan)


@app.route("/api/v1/test/alarm", methods=["POST"])
def api_v1_test_alarm():
    """Prova o caminho inteiro (strobe → repouso vermelho → ecos) pela UI."""
    data = request.get_json(force=True, silent=True) or {}
    sev = data.get("severity") if data.get("severity") in ("critical", "warn") else "critical"
    from server.wrapper.contract import Event
    plan = engine.submit(Event("alert", "web", time.time(), None, {
        "severity": sev, "system": "TESTE", "headline": "alarme de teste",
        "detail": "disparado pela web", "ref": "test:web",
    }))
    return jsonify(plan)


@app.route("/api/v1/heartbeat", methods=["POST"])
def api_v1_heartbeat():
    """Produtor declara que está vivo + intervalo → dead-man no painel."""
    data = request.get_json(force=True, silent=True) or {}
    source = str(data.get("source") or "")[:32]
    if not source:
        return jsonify({"error": "'source' required", "field": "source"}), 422
    try:
        interval = int(data["interval_s"]) if data.get("interval_s") else None
    except (TypeError, ValueError):
        interval = None
    engine.heartbeat(source, max(5, interval) if interval else None)
    return jsonify({"ok": True})


def _hook_authorized():
    """Optional bearer token for locally forwarded hooks."""
    want = os.environ.get("LED_HOOK_TOKEN")
    if not want:
        return True
    got = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    import hmac
    return hmac.compare_digest(got, want)


@app.route("/api/v1/hooks/<kind>", methods=["POST"])
def api_v1_hooks(kind):
    """Monitores externos → incidentes. ?system=SERVER&severity=warn ajustam."""
    from server.wrapper import hooks
    if not _hook_authorized():
        return jsonify({"error": "unauthorized"}), 401
    raw = request.get_data(as_text=True) or "{}"
    try:
        body = json.loads(raw)  # SNS manda text/plain
    except ValueError:
        return jsonify({"error": "body must be JSON"}), 400
    defaults = {k: request.args[k] for k in ("system", "severity") if request.args.get(k)}
    if kind == "sns":
        k = hooks.sns_kind(body)
        if k == "confirm":
            return jsonify({"error": "Confirm subscriptions in your AWS console"}), 400
        envelopes = hooks.from_sns(body, defaults) if k == "notification" else []
    elif kind == "alertmanager":
        envelopes = hooks.from_alertmanager(body, defaults)
    elif kind == "generic":
        envelopes = hooks.from_generic(body, defaults)
    else:
        return jsonify({"error": f"unknown hook '{kind}'"}), 404
    results = []
    for env in envelopes:
        try:
            results.append(engine.submit(_validate_event(env)))
        except ContractError as e:
            _reject(e, env)
            results.append({"error": e.reason, "field": e.field})
    return jsonify({"accepted": len([r for r in results if "error" not in r]), "results": results})


@app.route("/api/v1/event/ack", methods=["POST"])
def api_v1_event_ack():
    """Ack de alerta — cancela ecos + badge. {ref} ou {all: true}."""
    data = request.get_json(force=True, silent=True) or {}
    n = engine.ack(ref=data.get("ref"), all_alerts=bool(data.get("all")))
    return jsonify({"acked": n})


@app.route("/api/v1/events", methods=["GET"])
def api_v1_events():
    """Estado do wrapper p/ debug — dia, pending, alerts, kpi slots."""
    s = _store.state
    try:
        limit = int(request.args.get("limit", "20"))
    except ValueError:
        limit = 20
    return jsonify({
        "day": {k: s[k] for k in ("day", "received_minor", "payments",
                                  "customers", "refunded_minor", "goal_minor")},
        "pending": s["pending"][:limit],
        "alerts": {r: {"active": True, "sev": i["severity"], "echoes_done": i.get("echoes_done", 0),
                       "last_fire": i.get("last_fire")} for r, i in _store.active_incidents().items()},
        "incidents": _store.incidents_view(),
        "kpi_slots": s["kpi_slots"],
        "next_reminder": s.get("next_reminder"),
        "wrapper": engine.status(),
    })


@app.route("/api/v1/history", methods=["GET"])
def api_v1_history():
    """Histórico do que foi enviado ao LED — timeline + replay."""
    try:
        limit = max(1, min(500, int(request.args.get("limit", "50"))))
    except ValueError:
        limit = 50
    kind = "kpi" if request.args.get("kind") == "kpi" else "events"
    rows = _store.history(limit=limit, kind=kind)
    for r in rows:
        r.pop("payload", None)  # lista leve; replay busca o payload pelo id
    return jsonify({"history": rows})


@app.route("/api/v1/history/<int:eid>/replay", methods=["POST"])
def api_v1_history_replay(eid):
    """Re-envia um evento do histórico pro painel (payload original)."""
    entry = _store.history_entry(eid)
    if entry is None:
        return jsonify({"error": f"history entry {eid} not found"}), 404
    envelope = {"type": entry.get("type"), "source": "manual",
                "payload": entry.get("payload") or {}}
    try:
        event = _validate_event(envelope)
    except ContractError as e:
        return _reject(e, envelope)
    # replay=True (review #2): display-only — NÃO re-aplica side effects
    # (agregados do dia) nem duplica no histórico.
    plan = engine.submit(event, replay=True)
    plan["replayed"] = True
    return jsonify(plan)


@app.route("/api/v1/render", methods=["POST"])
def api_v1_render():
    """Render a frame on the server and return PNG bytes.

    Same body shape as /api/text|image|kpi|emoji|mode (with a top-level
    `type` field selecting which). Does NOT push to the panel — useful for
    'preview-while-typing' style UI and offline testing.
    """
    data = request.get_json(force=True, silent=True) or {}
    t = data.get("type", "text")

    try:
        if t == "text":
            text = data.get("text", "")
            scale = data.get("scale", 1)
            brightness = data.get("brightness", DEFAULT_BRIGHTNESS)
            bg_mode = data.get("bg_mode")
            if bg_mode:
                # Overlay path — preview matches the bg_mode panel dispatch.
                overlay = renderer.render_text_overlay(
                    text=text,
                    color=data.get("color"),
                )
                base = renderer.render_animation_frame(
                    mode=bg_mode,
                    frame_num=int(data.get("preview_frame", 0)),
                    speed=data.get("bg_speed", 0.05),
                    brightness=brightness,
                )
                base = base.convert("RGBA")
                base.alpha_composite(overlay)
                img = base.convert("RGB")
            else:
                # fit_mode scroll preview mirrors what the panel would do.
                fit_mode = data.get("fit_mode", "auto")
                force_scroll = data.get("scroll") is True or fit_mode == "scroll"
                if force_scroll or (
                    fit_mode != "static"
                    and renderer.compute_text_layout(text, scale=scale)["strategy"] == "scroll"
                ):
                    text_width = renderer.get_text_width(text)
                    cycle = MATRIX_WIDTH + text_width if text_width else 1
                    frame = int(data.get("preview_frame", 0))
                    offset = MATRIX_WIDTH - (frame * DEFAULT_SCROLL_SPEED) % cycle
                    img = renderer.render_scrolling_text(
                        text=text, color=data.get("color"),
                        offset=offset, brightness=brightness,
                    )
                else:
                    img = renderer.render_text(
                        text=text,
                        color=data.get("color"),
                        bg_color=data.get("bg_color"),
                        scale=scale,
                        brightness=brightness,
                    )
        elif t == "kpi":
            img = renderer.render_kpi(
                label=data.get("label", "KPI"),
                value=data.get("value", ""),
                subtitle=data.get("subtitle", ""),
                color=data.get("color", "green"),
                bar_pct=data.get("bar_pct"),
                brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
            )
        elif t == "emoji":
            img = renderer.render_emoji(
                emoji=data.get("emoji"),
                bg_color=data.get("bg_color"),
                brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
            )
        elif t == "kpi_clock":
            img = renderer.render_kpi_clock_frame(
                value=data.get("value", ""),
                amount=data.get("amount", data.get("subtitle", "")),
                color=data.get("color", "green"),
                bar_pct=data.get("bar_pct"),
                brightness=brightness,
                frame=int(data.get("preview_frame", 0)),
                label=data.get("label", "KPI"),
                # Preview shows the brightened state on every 5th frame so
                # the dashboard UI shows the pulse effect without waiting
                # for a real second boundary.
                flash=(int(data.get("preview_frame", 0)) % 5 == 0),
            )
        elif t == "dual_status":
            img = renderer.render_bc_status_frame(
                mrr=data.get("mrr", data.get("value", "")),
                count=data.get("count", data.get("subtitle", "")),
                color=data.get("color", "green"),
                count_color=data.get("count_color", "orange"),
                brightness=brightness,
                flash=(int(data.get("preview_frame", 0)) % 5 == 0),
            )
        elif t == "mode":
            img = renderer.render_animation_frame(
                mode=data.get("mode", "rainbow"),
                frame_num=int(data.get("preview_frame", 0)),
                speed=data.get("speed", 0.05),
                brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
            )
        elif t == "kpi_wall":
            # Mirror the worker dispatch: overlay two big numbers on a
            # server-side animation frame. When the bottom overflows and
            # fit_mode allows scroll, preview the scrolling frame instead.
            bg_mode = data.get("bg_mode", "matrix")
            if bg_mode not in ANIMATION_MODES:
                return jsonify({"error": f"Unknown bg_mode: {bg_mode}. Available: {ANIMATION_MODES}"}), 400
            top = data.get("top", "")
            bottom = data.get("bottom", "")
            fit_mode = data.get("fit_mode", "auto")
            bottom_layout = renderer.compute_overlay_fit(bottom) if bottom else {"strategy": "static"}

            if fit_mode == "scroll" or (fit_mode == "auto" and bottom_layout["strategy"] == "scroll"):
                img = renderer.render_kpi_wall_scroll_frame(
                    top=top, bottom=bottom,
                    top_color=data.get("top_color", "green"),
                    bottom_color=data.get("bottom_color", "green"),
                    bg_mode=bg_mode,
                    bg_speed=data.get("bg_speed", 0.05),
                    brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
                    frame=int(data.get("preview_frame", 0)),
                )
            else:
                base = renderer.render_animation_frame(
                    mode=bg_mode,
                    frame_num=int(data.get("preview_frame", 0)),
                    speed=data.get("bg_speed", 0.05),
                    brightness=data.get("brightness", DEFAULT_BRIGHTNESS),
                ).convert("RGBA")
                overlay = renderer.render_kpi_overlay(
                    top=top, bottom=bottom,
                    top_color=data.get("top_color", "green"),
                    bottom_color=data.get("bottom_color", "green"),
                )
                base.alpha_composite(overlay)
                img = base.convert("RGB")
        else:
            return jsonify({"error": f"Unknown type: {t}"}), 400
    except Exception as e:
        return jsonify({"error": f"Render failed: {e}"}), 400

    scale = max(1, min(16, int(data.get("scale_preview", 8))))  # review #11: clamp OOM
    big = img.resize((MATRIX_WIDTH * scale, MATRIX_HEIGHT * scale), Image.NEAREST)
    buf = io.BytesIO()
    big.save(buf, format="PNG")
    resp = Response(buf.getvalue(), mimetype="image/png")
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.route("/api/v1/openapi.json", methods=["GET"])
def api_v1_openapi():
    """Hand-written OpenAPI 3.1 spec for the v1 surface."""
    return jsonify(_openapi_spec())


@app.route("/docs", methods=["GET"])
def docs():
    """Swagger UI loaded from CDN against /api/v1/openapi.json."""
    return Response(_SWAGGER_HTML, mimetype="text/html")


_SWAGGER_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>LED Dashboard API</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css">
  <style>body { margin: 0; background: #0e0e12; }</style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: "/api/v1/openapi.json",
      dom_id: "#swagger-ui",
      deepLinking: true,
    });
  </script>
</body>
</html>"""


def _openapi_spec():
    """OpenAPI 3.1 — paths only document the v1 surface; legacy /api/* are
    not advertised but remain functional aliases."""
    return {
        "openapi": "3.1.0",
        "info": {
            "title": "LED Dashboard API",
            "version": VERSION,
            "description": (
                "Control a 64×64 LED panel (Pimoroni Interstate 75W). All v1 "
                "JSON responses are wrapped in `{ok: bool, data?: ..., "
                "error?: string}`. Binary responses (PNG previews) are raw."
            ),
        },
        "servers": [
            {"url": "/", "description": "Same origin"},
        ],
        "tags": [
            {"name": "send", "description": "Push content to the panel"},
            {"name": "control", "description": "Queue + display lifecycle"},
            {"name": "observe", "description": "Read state — preview, status, logs"},
        ],
        "paths": {
            "/api/v1/text": {
                "post": {
                    "tags": ["send"],
                    "summary": "Display text",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/TextRequest"}}}},
                    "responses": {"200": {"description": "Queued", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Envelope"}}}}},
                }
            },
            "/api/v1/image": {
                "post": {
                    "tags": ["send"],
                    "summary": "Display an image",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ImageRequest"}}}},
                    "responses": {"200": {"description": "Queued"}},
                }
            },
            "/api/v1/kpi": {
                "post": {
                    "tags": ["send"],
                    "summary": "Display a KPI card",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/KpiRequest"}}}},
                    "responses": {"200": {"description": "Queued"}},
                }
            },
            "/api/v1/kpi_wall": {
                "post": {
                    "tags": ["send"],
                    "summary": "Display a KPI wall — two numbers over animated bg",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/KpiWallRequest"}}}},
                    "responses": {"200": {"description": "Queued"}},
                }
            },
            "/api/v1/kpi_clock": {
                "post": {
                    "tags": ["send"],
                    "summary": "Display a KPI card with a flashing clock in the middle",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/KpiClockRequest"}}}},
                    "responses": {"200": {"description": "Queued"}},
                }
            },
            "/api/v1/dual_status": {
                "post": {
                    "tags": ["send"],
                    "summary": "Duplo status — two big numbers (MRR + count) with flashing timestamp",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/DualStatusRequest"}}}},
                    "responses": {"200": {"description": "Queued"}},
                }
            },
            "/api/v1/emoji": {
                "post": {
                    "tags": ["send"],
                    "summary": "Display an emoji",
                    "requestBody": {"required": False, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/EmojiRequest"}}}},
                    "responses": {"200": {"description": "Queued"}},
                }
            },
            "/api/v1/mode": {
                "post": {
                    "tags": ["send"],
                    "summary": "Start a Pico-side animation",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ModeRequest"}}}},
                    "responses": {"200": {"description": "Started"}},
                }
            },
            "/api/v1/queue": {
                "post": {
                    "tags": ["send"],
                    "summary": "Start a multi-item slideshow",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/QueueRequest"}}}},
                    "responses": {"200": {"description": "Slideshow started"}},
                }
            },
            "/api/v1/image/upload": {
                "post": {
                    "tags": ["send"],
                    "summary": "Upload an image to images/ for later reuse",
                    "requestBody": {
                        "required": True,
                        "content": {"multipart/form-data": {"schema": {"type": "object", "properties": {"file": {"type": "string", "format": "binary"}}}}},
                    },
                    "responses": {"200": {"description": "Uploaded", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Envelope"}}}}},
                }
            },
            "/api/v1/emoji": {
                "post": {
                    "tags": ["send"],
                    "summary": "Display an emoji (random or specific)",
                    "requestBody": {"required": False, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/EmojiRequest"}}}},
                    "responses": {"200": {"description": "Queued"}},
                }
            },
            "/api/v1/clear": {
                "post": {
                    "tags": ["control"],
                    "summary": "Clear the panel + stop animations",
                    "responses": {"200": {"description": "Cleared"}},
                }
            },
            "/api/v1/reset": {
                "post": {
                    "tags": ["control"],
                    "summary": "Soft-reset the Pico (clears panel state)",
                    "responses": {"200": {"description": "Reset"}},
                }
            },
            "/api/v1/stop": {
                "post": {
                    "tags": ["control"],
                    "summary": "Stop running animation, keep the last frame on the panel",
                    "description": "Non-destructive — unlike /clear which blanks the panel.",
                    "responses": {"200": {"description": "Stopped"}},
                }
            },
            "/api/v1/demo": {
                "post": {
                    "tags": ["control"],
                    "summary": "Start the demo slideshow",
                    "responses": {"200": {"description": "Demo started"}},
                }
            },
            "/api/v1/status": {
                "get": {
                    "tags": ["observe"],
                    "summary": "Queue + display metrics",
                    "responses": {"200": {"description": "Status"}},
                }
            },
            "/api/v1/logs": {
                "get": {
                    "tags": ["observe"],
                    "summary": "Recent log entries (since `?since=<seq>`)",
                    "parameters": [
                        {"name": "since", "in": "query", "schema": {"type": "integer", "default": 0}},
                        {"name": "limit", "in": "query", "schema": {"type": "integer", "default": 200}},
                    ],
                    "responses": {"200": {"description": "Log tail"}},
                }
            },
            "/api/v1/preview": {
                "get": {
                    "tags": ["observe"],
                    "summary": "PNG of the last frame on the panel (8× upscaled)",
                    "responses": {"200": {"description": "PNG image", "content": {"image/png": {}}}},
                }
            },
            "/api/v1/render": {
                "post": {
                    "tags": ["observe"],
                    "summary": "Render a frame WITHOUT pushing it — returns PNG",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/RenderRequest"}}}},
                    "responses": {"200": {"description": "PNG", "content": {"image/png": {}}}},
                }
            },
            "/api/v1/images": {
                "get": {
                    "tags": ["observe"],
                    "summary": "List gallery image filenames",
                    "responses": {"200": {"description": "Gallery list"}},
                }
            },
            "/healthz": {
                "get": {
                    "tags": ["observe"],
                    "summary": "Liveness + version",
                    "responses": {"200": {"description": "OK"}},
                }
            },
        },
        "components": {
            "schemas": {
                "Envelope": {
                    "type": "object",
                    "properties": {
                        "ok":    {"type": "boolean"},
                        "data":  {"type": "object", "additionalProperties": True},
                        "error": {"type": "string"},
                    },
                    "required": ["ok"],
                },
                "RGB": {"type": "array", "items": {"type": "integer", "minimum": 0, "maximum": 255}, "minItems": 3, "maxItems": 3},
                "TextRequest": {
                    "type": "object",
                    "required": ["text"],
                    "properties": {
                        "text":        {"type": "string", "example": "HELLO"},
                        "color":       {"$ref": "#/components/schemas/RGB"},
                        "bg_color":    {"$ref": "#/components/schemas/RGB"},
                        "scale":       {"type": "number", "default": 1},
                        "scroll":      {"type": "boolean", "default": False},
                        "effect":      {"type": "string", "enum": list(TEXT_EFFECTS), "nullable": True},
                        "bg_mode":     {"type": "string", "enum": list(ANIMATION_MODES), "nullable": True, "description": "Animate this mode behind the text"},
                        "bg_speed":    {"type": "number", "default": 0.05},
                        "fit_mode":    {"type": "string", "enum": ["auto", "static", "scroll"], "default": "auto", "description": "auto: biggest fit or scroll; static: shrink+clip; scroll: force scroll"},
                        "brightness":  {"type": "integer", "default": DEFAULT_BRIGHTNESS, "minimum": 1, "maximum": 100},
                        "duration":    {"type": "number",  "default": DEFAULT_DURATION},
                    },
                },
                "ImageRequest": {
                    "type": "object",
                    "description": "Provide exactly one of file/base64.",
                    "properties": {
                        "file":        {"type": "string", "description": "Path under images/"},
                        "base64":      {"type": "string", "description": "Base64-encoded image bytes"},
                        "brightness":  {"type": "integer", "default": DEFAULT_BRIGHTNESS},
                        "duration":    {"type": "number",  "default": DEFAULT_DURATION},
                    },
                },
                "KpiRequest": {
                    "type": "object",
                    "required": ["value"],
                    "properties": {
                        "label":       {"type": "string", "example": "STOCK"},
                        "value":       {"type": "string", "example": "+$127"},
                        "subtitle":    {"type": "string"},
                        "color":       {"type": "string", "enum": list(COLOR_PRESETS.keys()), "default": "green"},
                        "bar_pct":     {"type": "integer", "minimum": 0, "maximum": 100, "nullable": True},
                        "brightness":  {"type": "integer", "default": DEFAULT_BRIGHTNESS},
                        "duration":    {"type": "number",  "default": DEFAULT_DURATION},
                    },
                },
                "EmojiRequest": {
                    "type": "object",
                    "properties": {
                        "emoji":       {"type": "string", "description": "Single emoji char; omit for random"},
                        "bg_color":    {"$ref": "#/components/schemas/RGB"},
                        "brightness":  {"type": "integer", "default": DEFAULT_BRIGHTNESS},
                        "duration":    {"type": "number",  "default": DEFAULT_DURATION},
                    },
                },
                "ModeRequest": {
                    "type": "object",
                    "required": ["mode"],
                    "properties": {
                        "mode":        {"type": "string", "enum": list(ANIMATION_MODES)},
                        "speed":       {"type": "number", "default": 0.05},
                        "brightness":  {"type": "integer", "default": DEFAULT_BRIGHTNESS},
                        "duration":    {"type": "number",  "default": DEFAULT_DURATION},
                    },
                },
                "QueueRequest": {
                    "type": "object",
                    "required": ["items"],
                    "properties": {
                        "items":       {"type": "array", "items": {"type": "object"}},
                        "interval":    {"type": "number", "default": DEFAULT_DURATION},
                        "loop":        {"type": "boolean", "default": True},
                    },
                },
                "RenderRequest": {
                    "type": "object",
                    "required": ["type"],
                    "properties": {
                        "type":          {"type": "string", "enum": ["text", "kpi", "emoji", "mode", "kpi_wall", "kpi_clock", "dual_status"]},
                        "text":          {"type": "string"},
                        "color":         {"$ref": "#/components/schemas/RGB"},
                        "bg_mode":       {"type": "string", "enum": list(ANIMATION_MODES), "nullable": True},
                        "bg_speed":      {"type": "number"},
                        "mode":          {"type": "string", "enum": list(ANIMATION_MODES)},
                        "preview_frame": {"type": "integer", "default": 0, "description": "Frame number for animation/mode previews"},
                        "scale_preview": {"type": "integer", "default": 8, "minimum": 1, "maximum": 16},
                        "value":         {"type": "string", "description": "kpi / kpi_clock: hero metric; dual_status: alias for mrr"},
                        "label":         {"type": "string", "description": "kpi / kpi_clock: small top-left label"},
                        "amount":        {"type": "string", "description": "kpi_clock: bottom line (alias for subtitle)"},
                        "mrr":           {"type": "string", "description": "dual_status: top number"},
                        "count":         {"type": "string", "description": "dual_status: bottom number (customer count)"},
                        "count_color":   {"type": "string", "enum": list(COLOR_PRESETS.keys()), "default": "orange", "description": "dual_status: customer count color"},
                        "top":           {"type": "string", "description": "kpi_wall: top-left label"},
                        "bottom":        {"type": "string", "description": "kpi_wall: bottom-right label"},
                        "top_color":     {"type": "string", "enum": list(COLOR_PRESETS.keys()), "default": "green"},
                        "bottom_color":  {"type": "string", "enum": list(COLOR_PRESETS.keys()), "default": "green"},
                        "fit_mode":      {"type": "string", "enum": ["auto", "static", "scroll"], "default": "auto"},
                    },
                },
                "KpiWallRequest": {
                    "type": "object",
                    "description": "KPI wall — two big numbers over an animated background.",
                    "properties": {
                        "top":           {"type": "string", "example": "100"},
                        "bottom":        {"type": "string", "example": "R$ 18K"},
                        "top_color":     {"type": "string", "enum": list(COLOR_PRESETS.keys()), "default": "green"},
                        "bottom_color":  {"type": "string", "enum": list(COLOR_PRESETS.keys()), "default": "green"},
                        "bg_mode":       {"type": "string", "enum": list(ANIMATION_MODES), "default": "matrix"},
                        "bg_speed":      {"type": "number", "default": 0.05},
                        "fit_mode":      {"type": "string", "enum": ["auto", "static", "scroll"], "default": "auto", "description": "applies to the bottom line: auto scrolls on overflow, static clips, scroll forces scroll"},
                        "brightness":    {"type": "integer", "default": DEFAULT_BRIGHTNESS},
                        "duration":      {"type": "number", "default": DEFAULT_DURATION},
                    },
                },
                "KpiClockRequest": {
                    "type": "object",
                    "description": "KPI card with a flashing dd/MM/yyyy-HH:mm:ss clock in the middle.",
                    "required": ["value"],
                    "properties": {
                        "label":       {"type": "string", "example": "PnL"},
                        "value":       {"type": "string", "example": "+$127"},
                        "amount":      {"type": "string", "description": "Bottom line; alias for subtitle", "example": "3 positions"},
                        "color":       {"type": "string", "enum": list(COLOR_PRESETS.keys()), "default": "green"},
                        "bar_pct":     {"type": "integer", "minimum": 0, "maximum": 100, "nullable": True},
                        "brightness":  {"type": "integer", "default": DEFAULT_BRIGHTNESS},
                        "duration":    {"type": "number", "default": DEFAULT_DURATION},
                    },
                },
                "DualStatusRequest": {
                    "type": "object",
                    "description": "Duplo status — two big bold numbers (MRR + customer count) with a flashing timestamp between them.",
                    "required": ["mrr"],
                    "properties": {
                        "mrr":         {"type": "string", "description": "Top number (MRR); alias for 'value'", "example": "28k"},
                        "count":       {"type": "string", "description": "Bottom number (customer count); alias for 'subtitle'", "example": "150"},
                        "color":       {"type": "string", "enum": list(COLOR_PRESETS.keys()), "default": "green", "description": "MRR color"},
                        "count_color": {"type": "string", "enum": list(COLOR_PRESETS.keys()), "default": "orange", "description": "Customer count color"},
                        "brightness":  {"type": "integer", "default": DEFAULT_BRIGHTNESS},
                        "duration":    {"type": "number", "default": DEFAULT_DURATION},
                    },
                },
            }
        },
    }


# ── Programmatic /api/v1/* aliases ────────────────────────
# After all routes are defined, mirror every /api/<x> under /api/v1/<x>
# so external callers can use the documented stable namespace. The v1
# envelope hook adds {ok, data, error} wrapping automatically.

_LEGACY_PREFIX = "/api/"
_V1_PREFIX = "/api/v1/"


_V1_ALIAS_DENYLIST = {"reset", "demo"}  # review #9: perigosos não ganham alias público


def _alias_v1_routes():
    seen = set()
    for rule in list(app.url_map.iter_rules()):
        path = rule.rule
        if not path.startswith(_LEGACY_PREFIX) or path.startswith(_V1_PREFIX):
            continue
        legacy_path = path[len(_LEGACY_PREFIX):].strip("/")
        if legacy_path in _V1_ALIAS_DENYLIST:
            continue
        v1_path = _V1_PREFIX + path[len(_LEGACY_PREFIX):]
        # Skip if v1 path was explicitly registered already
        if any(r.rule == v1_path for r in app.url_map.iter_rules()):
            continue
        view = app.view_functions[rule.endpoint]
        endpoint = "v1_alias_" + rule.endpoint
        if endpoint in seen:
            continue
        seen.add(endpoint)
        methods = [m for m in rule.methods if m not in ("HEAD", "OPTIONS")]
        app.add_url_rule(v1_path, endpoint, view, methods=methods)


_alias_v1_routes()


# ── Main ──────────────────────────────────────────────────

def main():
    """Entry point used by `python -m server` (see server/__main__.py)."""
    parser = argparse.ArgumentParser(description="LED Matrix Dashboard API", allow_abbrev=False)
    parser.add_argument("--demo", action="store_true", help="Start in demo mode (cycles all features)")
    parser.add_argument("--port", type=int, default=PORT, help=f"Port (default {PORT})")
    target = parser.add_mutually_exclusive_group()
    target.add_argument("--mock", action="store_true", help="Simulate a panel (default)")
    target.add_argument("--device", metavar="PORT", help="Use this MicroPython serial port")
    args = parser.parse_args()
    if _USE_MOCK:
        logger.info("Simulating a panel. No serial device opened.")
    engine.start()

    logger.info(f"LED Dashboard API starting on {HOST}:{args.port}")
    logger.info(f"Matrix: {MATRIX_WIDTH}x{MATRIX_HEIGHT}")

    if args.demo:
        # Small delay so the worker thread starts first
        threading.Timer(1.0, start_demo).start()

    app.run(host=HOST, port=args.port, threaded=True)


if __name__ == "__main__":
    main()
