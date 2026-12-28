"""Interstate 75W display driver via mpremote.

Two paths to the panel, both serialized through a single USB lock:

  1. push_image()      — Pi renders a PIL frame, sends as image.raw,
                          Pico runs animator.render_raw().
  2. start_animation() — Pico runs animator.run_batch() in a loop on the RP2040
                          itself; Pi only pumps small batches and stops on
                          request. This is how rainbow/sparkle/fire/etc. now
                          run, instead of pushing one frame per second over USB.

mpremote is always invoked with `resume` so the Interstate75 instance and the
animator module stay resident in REPL state across calls — no per-frame
hardware re-init.
"""

import hashlib
import io
import json
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import logging
import time
from pathlib import Path

from PIL import Image

from .config import MPREMOTE_CMD, IMAGE_RAW_FILE, MATRIX_WIDTH, MATRIX_HEIGHT

logger = logging.getLogger(__name__)

ANIMATOR_FILE = Path(__file__).parent / "animator.py"

# Boot the Pico animator (import-time init) on first call. Sets _c, _g, _W, _H,
# _overlay in the animator module's globals. Idempotent thanks to Python's
# module cache (still cheap with `mpremote resume`).
_BOOT_CODE = "import animator"

# Render a static frame (image.raw was just cp'd over).
_RENDER_RAW_CODE = "import animator; animator.render_raw()"

# Efeitos de texto e modos (matrix, fire…) andam por QUADRO, não por tempo —
# foram desenhados para ~30 fps. A 6 fps (subprocess) rodavam 5× lentos; com a
# serial persistente rodariam 2× rápidos. O pump segura esses em 30 fps; os
# modos por tempo (digest/announcement/alarm/kpi_clock) rodam no máximo.
FRAME_FX_FPS = 30

_FRAME_MS_RE  = re.compile(r"FRAME_MS\s+(\d+)")
_BATCH_MS_RE  = re.compile(r"BATCH_MS\s+(\d+)\s+COUNT\s+(\d+)")
_TEXTFX_MS_RE = re.compile(r"TEXTFX_MS\s+(\d+)\s+COUNT\s+(\d+)")

# Text effects we can render natively on the Pico via animator.run_text_fx().
# Anything not in here falls back to the Pi-side render+push path in api.py.
PICO_TEXT_FX = frozenset({
    "wave", "bounce", "typewriter", "flash", "scanner",
    "rain", "scroll", "zoom", "glitch", "explode", "word_by_word",
})


def _find_mpremote():
    venv_bin = Path(sys.executable).parent
    candidate = venv_bin / "mpremote"
    if candidate.exists():
        return str(candidate)
    found = shutil.which("mpremote")
    if found:
        return found
    return MPREMOTE_CMD


class PicoLink:
    """Conexão serial PERSISTENTE com o Pico (raw REPL do próprio mpremote).

    Até out/2026 cada comando — inclusive cada QUADRO de animação — abria um
    processo `mpremote resume exec ...` novo (~150 ms de Python + serial).
    Medido no hardware: 6,2 quadros/s no painel e todo envio esperando um
    processo. Mantendo a serial aberta: 11 ms por comando, 45 fps com 1
    quadro/chamada, 62 fps com 2 (benchmark 15/10).

    Mesma semântica do `mpremote resume`: não dá soft-reset ao conectar.
    Qualquer TransportError fecha a conexão; a próxima chamada reabre.
    """

    def __init__(self, device=None):
        self.device = device
        self._t = None

    @staticmethod
    def available():
        try:
            import mpremote.transport_serial  # noqa: F401
            return True
        except Exception:
            return False

    def _find_device(self):
        if self.device:
            return self.device
        by_id = Path("/dev/serial/by-id")
        if by_id.exists():
            for p in sorted(by_id.iterdir()):
                if "MicroPython" in p.name:
                    return str(p)
        for cand in ("/dev/ttyACM0", "/dev/ttyACM1"):
            if Path(cand).exists():
                return cand
        raise RuntimeError("Pico não encontrado em /dev/serial/by-id nem /dev/ttyACM*")

    def _open(self, soft_reset=False):
        from mpremote.transport_serial import SerialTransport
        self.close()
        t = SerialTransport(self._find_device(), baudrate=115200)
        t.enter_raw_repl(soft_reset=soft_reset)
        self._t = t

    def close(self):
        if self._t is not None:
            try:
                self._t.exit_raw_repl()
            except Exception:
                pass
            try:
                self._t.close()
            except Exception:
                pass
        self._t = None

    def soft_reset(self):
        """Ctrl-D no raw REPL: estado MicroPython limpo (bootstrap)."""
        self._open(soft_reset=True)

    def exec(self, code, timeout=20):
        """→ (ok, stdout, stderr). Reabre uma vez se a serial caiu."""
        for attempt in (1, 2):
            try:
                if self._t is None:
                    self._open()
                out, err = self._t.exec_raw(code, timeout=timeout)
                out = out.decode(errors="replace").strip()
                err = err.decode(errors="replace").strip()
                return (not err), out, err
            except Exception as e:
                self.close()
                if attempt == 2:
                    return False, "", f"{type(e).__name__}: {e}"
                time.sleep(0.2)

    def put(self, local_path, remote_name):
        try:
            if self._t is None:
                self._open()
            self._t.fs_writefile(remote_name, Path(local_path).read_bytes(), chunk_size=2048)
            return True, ""
        except Exception as e:
            self.close()
            return False, f"{type(e).__name__}: {e}"


class Display:
    """Drives the Interstate 75W via mpremote (resume mode, USB-locked)."""

    def __init__(self):
        import os
        self._mpremote = [_find_mpremote()]
        if os.environ.get("LED_DEVICE"):
            self._mpremote.extend(["connect", os.environ["LED_DEVICE"]])
        self._tmpdir = tempfile.mkdtemp(prefix="led_dashboard_")
        self._lock = threading.Lock()
        logger.info(f"Temp dir: {self._tmpdir}")
        self._last_push = 0
        self._min_interval = 0.3
        self._animator_uploaded = False
        self._last_overlay_hash = None  # bytes-hash of last overlay uploaded to Pico

        # Animation thread state
        self._anim_thread = None
        self._anim_stop = threading.Event()
        self._anim_mode = None
        self._anim_speed = 0.05
        self._anim_brightness = 70
        self._anim_overlay = None  # PIL RGBA or None
        self._anim_frame = 0
        # Batch sizes — kept at 1 frame to minimize transition "pulses".
        # Each Pico _c.update() momentarily blanks the panel during the buffer
        # swap, which is visible as a brightness dip. The fewer updates between
        # a stop and the next steady-state cadence, the less the user perceives
        # the transition as a "3-flash announcement". fps impact vs 2-frame
        # batches is negligible because mpremote overhead is small.
        self._anim_first_batch_size = 1
        # Com a serial persistente (PicoLink) a chamada custa ~11 ms: 2 quadros
        # por chamada = ~62 fps e parada em ~30 ms. LED_LINK=subprocess volta
        # ao caminho antigo (1 processo por chamada → batch 1).
        import os as _os
        self._link = (PicoLink(_os.environ.get("LED_DEVICE")) if PicoLink.available()
                      and _os.environ.get("LED_LINK", "serial") != "subprocess" else None)
        self._anim_batch_size = 2 if self._link else 1
        # intervalo mínimo entre pushes estáticos: 0,3 s existia para não
        # empilhar processos mpremote; com a serial persistente, 30 ms
        self._min_interval = 0.03 if self._link else 0.3
        self._anim_fps = 0.0

        # Observability
        self.last_image = None
        self.last_push_ms = None
        self.last_frame_ms = None
        self.last_error = None
        self.push_count = 0
        self.error_count = 0
        self._push_total_time = 0.0

        # Wrapper caps — modos nativos que o firmware do Pico oferece.
        # Preenchido no bootstrap (_ensure_animator_locked); até lá, vazio
        # (engine usa a cadeia de fallback).
        self.caps = set()

        logger.info(f"Using mpremote: {self._mpremote}")

    # ── public state ──────────────────────────────────────

    def _ensure_tmpdir(self):
        """Recreate tmpdir if systemd-tmpfiles (or reboot) deleted it."""
        if not Path(self._tmpdir).exists():
            self._tmpdir = tempfile.mkdtemp(prefix="led_dashboard_")
            logger.info(f"Tmpdir recreated: {self._tmpdir}")
            self._animator_uploaded = False  # Pico FS wiped, need re-upload

    @property
    def avg_push_time(self):
        if self.push_count == 0:
            return 3.0
        return self._push_total_time / self.push_count

    @property
    def is_animating(self):
        return self._anim_thread is not None and self._anim_thread.is_alive()

    def status_dict(self):
        return {
            "push_count": self.push_count,
            "error_count": self.error_count,
            "last_push_ms": self.last_push_ms,
            "last_frame_ms": self.last_frame_ms,
            "last_error": self.last_error,
            "avg_push_ms": int(self.avg_push_time * 1000),
            "animating": self.is_animating,
            "anim_mode": self._anim_mode if self.is_animating else None,
            "anim_fps": round(self._anim_fps, 1) if self.is_animating else 0.0,
        }

    # ── static frame push ─────────────────────────────────

    def push_image(self, pil_image, cap=True, hold=False):
        """Render a PIL image to the panel as a single frame.

        Stops any active Pico-side animation first. Thread-safe.
        cap=False só para quem JÁ respeita PANEL_CURRENT_BUDGET_UNITS no
        quadro inteiro (o QR: o cap por pixel matava o contraste).
        """
        self.stop_animation()

        now = time.time()
        if now - self._last_push < self._min_interval:
            time.sleep(self._min_interval - (now - self._last_push))

        img = pil_image.resize((MATRIX_WIDTH, MATRIX_HEIGHT)).convert("RGB")
        # Over-current guard (config.PANEL_MAX_PIXEL): LUT rápida — sem isso,
        # um QR (grade densa de branco 255) derruba o Pico do USB e pode
        # rebootar o Pi inteiro (2026-10-12).
        from .config import PANEL_MAX_PIXEL
        if cap and PANEL_MAX_PIXEL < 255:
            # 1 tabela por banda: o Pillow 12 do Pi recusa 256 entradas em RGB
            # ("wrong number of lut entries") — todo push estático quebrava
            # desde 12/10 e o painel ficava parado até o PIN expirar
            _lut = [v * PANEL_MAX_PIXEL // 255 for v in range(256)] * 3
            img = img.point(_lut)
        self.last_image = img.copy()

        rgb_data = img.tobytes()

        t0 = time.time()
        with self._lock:
            self._ensure_animator_locked()
            if hold:
                ok = self._start_photo_locked(rgb_data)
            else:
                ok = self._push_fb_locked(rgb_data)
            if not ok and not hold:
                self._ensure_tmpdir()
                raw_path = Path(self._tmpdir) / IMAGE_RAW_FILE
                raw_path.write_bytes(rgb_data)
                ok = self._run_mpremote_locked(
                    ["cp", str(raw_path), f":{IMAGE_RAW_FILE}", "+", "exec", _RENDER_RAW_CODE],
                    parse_frame=True,
                )
        elapsed = time.time() - t0
        self.last_push_ms = int(elapsed * 1000)

        if ok:
            self.push_count += 1
            self._push_total_time += elapsed
            self._last_push = time.time()
            logger.info(
                f"Pushed {len(rgb_data)}B in {self.last_push_ms}ms (frame={self.last_frame_ms}ms)"
            )
        else:
            self.error_count += 1
        return ok

    def _start_photo_locked(self, rgb):
        """Confirm the RGB artwork on the Pico before starting its refresh loop."""
        import base64
        import zlib
        fb = bytearray(MATRIX_WIDTH * MATRIX_HEIGHT * 4)
        fb[0::4], fb[1::4], fb[2::4] = rgb[2::3], rgb[1::3], rgb[0::3]
        digest = hashlib.sha256(fb).hexdigest()
        encoded = base64.b64encode(zlib.compress(rgb)).decode("ascii")
        code = f"import animator; animator.set_photo('{encoded}','{digest}')"
        ok, out, err = self._run_mpremote_capture_locked(["exec", code])
        if not ok or f"PHOTO_OK {digest}" not in out.splitlines():
            logger.error("Pico did not confirm photo: %s", err or out)
            return False
        logger.info("Pico verified photo %s", digest)
        self._anim_stop.clear()
        self._anim_mode = "photo"
        self._anim_frame = 0
        self._anim_thread = threading.Thread(target=self._native_pump_loop,
                                             args=("run_photo",), name="photo", daemon=True)
        self._anim_thread.start()
        return True

    def push_raw_bytes(self, rgb_bytes):
        """Push pre-swapped BGR bytes (no R↔B applied). Used for clear()."""
        self.stop_animation()
        expected = MATRIX_WIDTH * MATRIX_HEIGHT * 3
        if len(rgb_bytes) != expected:
            self.last_error = f"Raw bytes size mismatch: {len(rgb_bytes)} != {expected}"
            logger.error(self.last_error)
            self.error_count += 1
            return False

        with self._lock:
            self._ensure_animator_locked()
            if self._push_fb_locked(rgb_bytes):
                return True
        self._ensure_tmpdir()
        raw_path = Path(self._tmpdir) / IMAGE_RAW_FILE
        raw_path.write_bytes(rgb_bytes)

        with self._lock:
            return self._run_mpremote_locked(
                ["cp", str(raw_path), f":{IMAGE_RAW_FILE}", "+", "exec", _RENDER_RAW_CODE],
                parse_frame=True,
            )

    _FB_CODE = ("import deflate,io,ubinascii,animator\n"
                "deflate.DeflateIO(io.BytesIO(ubinascii.a2b_base64('{b64}')),"
                "deflate.ZLIB).readinto(memoryview(animator._g))\n"
                "animator._c.update()\nprint('FRAME_MS 0')")

    def _push_fb_locked(self, rgb_bytes):
        """Quadro estático direto no framebuffer do Pico: ~66 ms medidos.

        O render_raw antigo copiava o arquivo e pintava pixel a pixel em
        MicroPython (cp + ~170 ms de loop → 450–1700 ms por envio). Aqui o Pi
        monta o framebuffer nativo do PicoGraphics (64×64×4, ordem B,G,R,0),
        comprime (tela de LED é quase toda preta: 16 KB → ~0,5 KB) e o Pico
        descomprime direto na memória do display. Sem link/deflate → False e
        o chamador usa o caminho antigo."""
        if self._link is None or getattr(self, "_fb_unsupported", False):
            return False
        import base64
        import zlib
        fb = bytearray(MATRIX_WIDTH * MATRIX_HEIGHT * 4)
        fb[0::4] = rgb_bytes[2::3]  # B
        fb[1::4] = rgb_bytes[1::3]  # G
        fb[2::4] = rgb_bytes[0::3]  # R
        b64 = base64.b64encode(zlib.compress(bytes(fb), 6)).decode()
        ok, _, err = self._link.exec(self._FB_CODE.format(b64=b64), timeout=10)
        if not ok:
            if "deflate" in err or "memoryview" in err or "ImportError" in err:
                self._fb_unsupported = True  # firmware sem deflate: não insiste
            logger.warning(f"push direto no framebuffer falhou: {err[-200:]}")
            return False
        self.last_frame_ms = 0
        return True

    def clear(self):
        black = bytes(MATRIX_WIDTH * MATRIX_HEIGHT * 3)
        self.last_image = Image.new("RGB", (MATRIX_WIDTH, MATRIX_HEIGHT), (0, 0, 0))
        return self.push_raw_bytes(black)

    # ── on-Pico animation ─────────────────────────────────

    def start_animation(self, mode, speed=0.05, brightness=70, overlay_rgba=None):
        """Run `mode` on the Pico in batched frames until stop_animation().

        overlay_rgba: optional 64x64 PIL RGBA image used as a text/UI overlay
        that is composited on top of every animation frame.
        """
        self.stop_animation()
        self._anim_mode = mode
        self._anim_speed = float(speed)
        self._anim_brightness = int(brightness)
        self._anim_overlay = overlay_rgba
        self._anim_frame = 0
        self._anim_fps = 0.0
        self._anim_stop.clear()

        # Push the overlay (or clear) before starting the loop.
        with self._lock:
            self._ensure_animator_locked()
            self._set_overlay_locked(overlay_rgba)

        # Render the first frame's preview now so the UI shows something
        # immediately while the first batch is still in flight.
        from .renderer import Renderer  # local import to avoid cycle
        try:
            preview = Renderer().render_animation_frame(
                mode=mode, frame_num=0, speed=self._anim_speed,
                brightness=self._anim_brightness,
            )
            if overlay_rgba is not None:
                preview = self._composite_preview(preview, overlay_rgba)
            self.last_image = preview
        except Exception:
            pass

        self._anim_thread = threading.Thread(
            target=self._anim_loop, name=f"anim-{mode}", daemon=True,
        )
        self._anim_thread.start()
        logger.info(
            f"Animation start: mode={mode} speed={speed} brightness={brightness} "
            f"overlay={'yes' if overlay_rgba else 'no'}"
        )

    def start_text_fx(self, effect, text, color, brightness=70):
        """Run a Pico-side text effect (wave/bounce/typewriter/flash/scanner).

        Eliminates the per-frame 12KB cp + 4096-pixel-loop that the Pi-side
        text-effect path needs, which was producing 3 visible "phase" pulses
        on the panel for every frame. Pico does the whole render natively.
        """
        if effect not in PICO_TEXT_FX:
            raise ValueError(f"effect {effect!r} not supported on Pico")

        self.stop_animation()
        self._anim_mode = f"fx:{effect}"
        self._anim_brightness = int(brightness)
        self._anim_frame = 0
        self._anim_fps = 0.0
        self._anim_stop.clear()

        with self._lock:
            self._ensure_animator_locked()
            # Text-fx doesn't use overlay — clear any cached overlay so it
            # doesn't bleed through into the new effect's clean black bg.
            self._set_overlay_locked(None)
            # Explode needs the rendered text's opaque pixel list uploaded
            # ONCE so the Pico can scatter from it. No per-frame upload.
            if effect == "explode":
                self._upload_explode_pixels_locked(text, color)

        # Live preview seed (Pi-side render of frame 0) — see existing
        # start_animation pattern.
        from .renderer import Renderer
        try:
            preview = Renderer().render_text_effect(
                effect=effect, text=text, frame=0,
                color=list(color), brightness=int(brightness),
            )[0]
            self.last_image = preview
        except Exception:
            pass

        self._anim_thread = threading.Thread(
            target=self._textfx_loop, name=f"textfx-{effect}", daemon=True,
            args=(effect, text, tuple(color), int(brightness)),
        )
        self._anim_thread.start()
        logger.info(f"Text-fx start: effect={effect} text={text!r}")

    def _textfx_loop(self, effect, text, color, brightness):
        """Loop sending small batches to animator.run_text_fx on the Pico."""
        batch = self._anim_batch_size  # 1 frame: minimizes transition pulses
        r, g, b = color
        # Escape any single quotes in user-supplied text for safe exec
        text_safe = text.replace("\\", "\\\\").replace("'", "\\'")

        from .renderer import Renderer
        renderer = Renderer()

        while not self._anim_stop.is_set():
            start_frame = self._anim_frame
            t0 = time.time()
            with self._lock:
                if self._anim_stop.is_set():
                    break
                if effect == "explode":
                    # Pixels were uploaded once at start; per-frame is just
                    # scatter math on the Pico.
                    code = (
                        f"import animator; animator.run_explode_step("
                        f"{start_frame}, {batch}, {brightness})"
                    )
                else:
                    code = (
                        f"import animator; animator.run_text_fx("
                        f"'{effect}', '{text_safe}', {start_frame}, {batch}, "
                        f"{r}, {g}, {b}, {brightness})"
                    )
                ok, stdout, _ = self._run_mpremote_capture_locked(["exec", code])
            elapsed = time.time() - t0

            if not ok:
                logger.warning(f"text-fx batch failed: {self.last_error}")
                time.sleep(0.3)
                continue

            m = _TEXTFX_MS_RE.search(stdout or "")
            if m:
                batch_ms = int(m.group(1))
                count = int(m.group(2))
                self._anim_fps = (count / (batch_ms / 1000.0)) if batch_ms else 0.0
            self._anim_frame += batch
            self._pace(t0, batch)

            # Pi-side preview snapshot so the dashboard reflects what's on the panel
            # (≤2/s: a 30 chamadas/s o render PIL por batch comeria a CPU do Pi)
            self.push_count += 1
            if time.time() - getattr(self, "_last_preview_ts", 0) < 0.5:
                continue
            self._last_preview_ts = time.time()
            try:
                preview, _done = renderer.render_text_effect(
                    effect=effect, text=text, frame=self._anim_frame - 1,
                    color=list(color), brightness=brightness,
                )
                self.last_image = preview
            except Exception:
                pass

    def start_kpi_clock(self, label, value, amount, color, bar_pct, brightness):
        """Run the KPI-with-clock animation natively on the Pico.

        Pi sends layout config + a unix-time baseline once via
        animator.set_kpi_clock(); after that the Pico renders every frame
        from its own ticking clock. No per-frame USB framebuffer push =
        no panel blanking (the 'whole-panel flash' artifact of push_image).
        The timestamp brightens for ~180ms at the top of each second,
        contained to the timestamp rows only.
        """
        self.stop_animation()
        self._anim_mode = "kpi_clock"
        self._anim_brightness = int(brightness)
        self._anim_frame = 0
        self._anim_fps = 0.0
        self._anim_stop.clear()

        if isinstance(color, (list, tuple)) and len(color) >= 3:
            r, g, b = int(color[0]), int(color[1]), int(color[2])
        else:
            r, g, b = 0, 255, 70

        # FIX (spec §4.1): epoch local-shifted, igual ao dual_status —
        # o Pico não tem TZ; time.time() cru faz o relógio do kpi_clock
        # mostrar UTC (1h a menos no BST).
        import calendar as _cal
        pi_now = int(_cal.timegm(time.localtime()))
        bp_arg = -1 if bar_pct is None else int(bar_pct)

        # Escape strings for safe single-quoted MicroPython exec.
        def _esc(s):
            return str(s).replace("\\", "\\\\").replace("'", "\\'")

        label_e = _esc(label)[:10]
        value_e = _esc(value)
        amount_e = _esc(amount)

        code = (
            f"import animator; animator.set_kpi_clock("
            f"'{label_e}', '{value_e}', '{amount_e}', "
            f"{r}, {g}, {b}, {bp_arg}, {pi_now})"
        )

        with self._lock:
            self._ensure_animator_locked()
            # Clear any previous overlay so it doesn't bleed through.
            self._set_overlay_locked(None)
            ok, _, _ = self._run_mpremote_capture_locked(["exec", code])
            if not ok:
                logger.error(f"KPI clock config upload failed: {self.last_error}")
                return

        # Seed the dashboard preview with a Pi-side render of frame 0.
        from .renderer import Renderer
        try:
            self.last_image = Renderer().render_kpi_clock_frame(
                value=value, amount=amount, color=[r, g, b],
                bar_pct=bar_pct, brightness=int(brightness), label=label,
                flash=True,
            )
        except Exception:
            pass

        self._anim_thread = threading.Thread(
            target=self._kpi_clock_loop, name="kpi-clock", daemon=True,
        )
        self._anim_thread.start()
        logger.info(
            f"KPI clock start: label={label!r} value={value!r} amount={amount!r}"
        )

    def _kpi_clock_loop(self):
        """Pump 1-frame batches to animator.run_kpi_clock(). Pico renders
        natively; Pi just sends the trigger and parses fps. No framebuffer
        upload per frame."""
        batch = self._anim_batch_size
        brightness = self._anim_brightness
        while not self._anim_stop.is_set():
            start_frame = self._anim_frame
            with self._lock:
                if self._anim_stop.is_set():
                    break
                code = (
                    f"import animator; animator.run_kpi_clock("
                    f"{start_frame}, {batch}, {brightness})"
                )
                ok, stdout, _ = self._run_mpremote_capture_locked(["exec", code])

            if not ok:
                logger.warning(f"kpi_clock batch failed: {self.last_error}")
                time.sleep(0.3)
                continue

            m = _TEXTFX_MS_RE.search(stdout or "")
            if m:
                batch_ms = int(m.group(1))
                count = int(m.group(2))
                self._anim_fps = (count / (batch_ms / 1000.0)) if batch_ms else 0.0
            self._anim_frame += batch
            self.push_count += 1  # tick the frontend's preview refresh

    # ── wrapper STAGE-CURATOR: announcement + alarm (spec §4.2/§4.3) ──

    @staticmethod
    def _esc_py(s):
        """Escape para embedder string em exec single-quoted."""
        return str(s).replace("\\", "\\\\").replace("'", "\\'")

    def start_announcement(self, cfg):
        """Cartão de evento 3-atos, 100% nativo no Pico (herald→feature→release).

        cfg: dict da spec §4.2 (tag/glyph/hero/steps/context/r,g,b/bar_pct/
        strobe/hold_ms). O punch é o envelope interno de PEN do firmware —
        o brightness do pump fica em 100.
        """
        self.stop_animation()
        self._anim_mode = "announcement"
        self._anim_frame = 0
        self._anim_fps = 0.0
        self._anim_brightness = 100
        self._anim_stop.clear()

        payload = json.dumps(cfg, ensure_ascii=False)
        code = (
            f"import animator; animator.set_announcement_json('{self._esc_py(payload)}')"
        )

        with self._lock:
            self._ensure_animator_locked()
            ok, _, _ = self._run_mpremote_capture_locked(["exec", code])
            if not ok:
                logger.error(f"announcement config upload failed: {self.last_error}")
                return

        self._anim_thread = threading.Thread(
            target=self._native_pump_loop, name="announcement", daemon=True,
            args=("run_announcement",),
        )
        self._anim_thread.start()
        logger.info(f"Announcement start: tag={cfg.get('tag')!r} hero={cfg.get('hero')!r}")

    def start_alarm(self, line1, line2, strobe_ms=4000, latch_ms=8000, brightness=100):
        """Alarme crítico P0 — strobe de painel inteiro + latch. Nativo."""
        self.stop_animation()
        self._anim_mode = "alarm"
        self._anim_frame = 0
        self._anim_fps = 0.0
        self._anim_brightness = int(brightness)
        self._anim_stop.clear()

        l1 = self._esc_py(line1)
        l2 = self._esc_py(line2)
        code = (
            f"import animator; animator.set_alarm("
            f"'{l1}', '{l2}', {int(strobe_ms)}, {int(latch_ms)}, 0)"
        )
        with self._lock:
            self._ensure_animator_locked()
            ok, _, _ = self._run_mpremote_capture_locked(["exec", code])
            if not ok:
                logger.error(f"alarm config upload failed: {self.last_error}")
                return

        self._anim_thread = threading.Thread(
            target=self._native_pump_loop, name="alarm", daemon=True,
            args=("run_alarm",),
        )
        self._anim_thread.start()
        logger.warning(f"Alarm start: line1={line1!r}")

    def _native_pump_loop(self, fn_name):
        """Pump genérico 1-frame para modos nativos do wrapper."""
        batch = self._anim_batch_size
        while not self._anim_stop.is_set():
            start_frame = self._anim_frame
            brightness = self._anim_brightness  # relido a cada batch (soft update muda)
            with self._lock:
                if self._anim_stop.is_set():
                    break
                code = f"import animator; animator.{fn_name}({start_frame}, {batch}, {brightness})"
                ok, stdout, _ = self._run_mpremote_capture_locked(["exec", code])
            if not ok:
                logger.warning(f"{fn_name} batch failed: {self.last_error}")
                time.sleep(0.3)
                continue
            m = _TEXTFX_MS_RE.search(stdout or "")
            if m:
                bms = int(m.group(1))
                cnt = int(m.group(2))
                self._anim_fps = (cnt / (bms / 1000.0)) if bms else 0.0
            self._anim_frame += batch
            self.push_count += 1

    # ── wrapper STAGE-CURATOR: digest (spec §4.4) ──

    def start_digest(self, cfg):
        """Modo digest nativo — slots rotacionam no Pico (6s/slot, ticks)."""
        self.stop_animation()
        self._anim_mode = "digest"
        self._anim_frame = 0
        self._anim_fps = 0.0
        self._anim_brightness = int(cfg.get("brightness", 70))
        self._anim_stop.clear()
        payload = json.dumps(cfg, ensure_ascii=False)
        code = (f"import animator; animator.set_digest_json('{self._esc_py(payload)}', 0)")
        with self._lock:
            self._ensure_animator_locked()
            ok, _, _ = self._run_mpremote_capture_locked(["exec", code])
            if not ok:
                logger.error(f"digest config upload failed: {self.last_error}")
                return
        self._anim_thread = threading.Thread(
            target=self._native_pump_loop, name="digest", daemon=True,
            args=("run_digest",),
        )
        self._anim_thread.start()
        logger.info(f"Digest start: {len(cfg.get('slots', []))} slots, badge={cfg.get('badge', 0)}")

    def update_digest(self, cfg):
        """Soft update — troca conteúdo sem resetar o dwell da rotação."""
        if self._anim_mode != "digest" or not self.is_animating:
            return False
        # brilho entra no pump já no próximo batch: a virada dia→noite chega
        # por soft update e antes só valia depois do próximo start_digest
        self._anim_brightness = int(cfg.get("brightness", self._anim_brightness))
        payload = json.dumps(cfg, ensure_ascii=False)
        code = (f"import animator; animator.set_digest_json('{self._esc_py(payload)}', 1)")
        with self._lock:
            ok, _, _ = self._run_mpremote_capture_locked(["exec", code])
            if not ok:
                logger.warning(f"digest soft update failed: {self.last_error}")
            return ok

    def start_dual_status(self, mrr, count, color, count_color, brightness):
        """Run the Duplo status animation natively on the Pico.

        Two big BOLD numbers (MRR top in `color`, customer count bottom in
        `count_color`) with a centered flashing timestamp between them.
        Same Pico-native path as start_kpi_clock — layout config + time
        baseline uploaded once, then 1-frame triggers. No per-frame
        framebuffer push = no panel blanking.
        """
        self.stop_animation()
        self._anim_mode = "dual_status"
        self._anim_brightness = int(brightness)
        self._anim_frame = 0
        self._anim_fps = 0.0
        self._anim_stop.clear()

        if isinstance(color, (list, tuple)) and len(color) >= 3:
            r, g, b = int(color[0]), int(color[1]), int(color[2])
        else:
            r, g, b = 0, 255, 70
        if isinstance(count_color, (list, tuple)) and len(count_color) >= 3:
            cr, cg, cb = int(count_color[0]), int(count_color[1]), int(count_color[2])
        else:
            cr, cg, cb = 255, 165, 0  # default orange — distinct from MRR green

        # Pico has no TZ database — time.localtime/gmtime on RP2040 always
        # returns UTC. To display Pi-local time on the panel, send a
        # local-shifted epoch: calendar.timegm(localtime()) treats the Pi's
        # local wall-clock as if it were UTC, so the Pico's UTC interpretation
        # yields the Pi's local time.
        import calendar as _cal
        pi_now = int(_cal.timegm(time.localtime()))

        def _esc(s):
            return str(s).replace("\\", "\\\\").replace("'", "\\'")

        mrr_e = _esc(mrr)
        count_e = _esc(count)

        code = (
            f"import animator; animator.set_dual_status("
            f"'{mrr_e}', '{count_e}', "
            f"{r}, {g}, {b}, {cr}, {cg}, {cb}, {pi_now})"
        )

        with self._lock:
            self._ensure_animator_locked()
            self._set_overlay_locked(None)
            ok, _, _ = self._run_mpremote_capture_locked(["exec", code])
            if not ok:
                logger.error(f"BC status config upload failed: {self.last_error}")
                return

        # Seed the dashboard preview with a Pi-side render of frame 0
        from .renderer import Renderer
        try:
            self.last_image = Renderer().render_bc_status_frame(
                mrr=mrr, count=count,
                color=[r, g, b], count_color=[cr, cg, cb],
                brightness=int(brightness), flash=True,
            )
        except Exception:
            pass

        self._anim_thread = threading.Thread(
            target=self._bc_status_loop, name="bc-status", daemon=True,
        )
        self._anim_thread.start()
        logger.info(
            f"Duplo status start: mrr={mrr!r} count={count!r}"
        )

    def _bc_status_loop(self):
        """Pump 1-frame batches to animator.run_dual_status()."""
        batch = self._anim_batch_size
        brightness = self._anim_brightness
        while not self._anim_stop.is_set():
            start_frame = self._anim_frame
            with self._lock:
                if self._anim_stop.is_set():
                    break
                code = (
                    f"import animator; animator.run_dual_status("
                    f"{start_frame}, {batch}, {brightness})"
                )
                ok, stdout, _ = self._run_mpremote_capture_locked(["exec", code])

            if not ok:
                logger.warning(f"bc_status batch failed: {self.last_error}")
                time.sleep(0.3)
                continue

            m = _TEXTFX_MS_RE.search(stdout or "")
            if m:
                batch_ms = int(m.group(1))
                count_n = int(m.group(2))
                self._anim_fps = (count_n / (batch_ms / 1000.0)) if batch_ms else 0.0
            self._anim_frame += batch
            self.push_count += 1

    def _pace(self, t0, frames):
        """Segura efeitos por-quadro em FRAME_FX_FPS (acorda cedo se pararem)."""
        wait = frames / FRAME_FX_FPS - (time.time() - t0)
        if wait > 0:
            self._anim_stop.wait(wait)

    def stop_animation(self):
        """Signal the animation thread to stop and wait for it (≤2s)."""
        if not self.is_animating:
            self._anim_thread = None
            return
        self._anim_stop.set()
        self._anim_thread.join(timeout=3.0)
        if self._anim_thread.is_alive():
            logger.warning("Animation thread did not exit within 3s")
        self._anim_thread = None
        logger.info(f"Animation stop: mode={self._anim_mode}")
        self._anim_mode = None
        self._anim_fps = 0.0

    def _anim_loop(self):
        mode = self._anim_mode
        speed = self._anim_speed
        brightness = self._anim_brightness
        # Start with a single-frame batch so the panel updates fast on the
        # first send, then ramp to the full batch size for throughput.
        batch = self._anim_first_batch_size

        from .renderer import Renderer
        renderer = Renderer()

        while not self._anim_stop.is_set():
            start_frame = self._anim_frame
            t0 = time.time()
            with self._lock:
                if self._anim_stop.is_set():
                    break
                code = (
                    f"import animator; animator.run_batch("
                    f"'{mode}', {start_frame}, {batch}, {speed}, {brightness})"
                )
                ok, stdout, _ = self._run_mpremote_capture_locked(["exec", code])
            elapsed = time.time() - t0
            # Ramp up batch size after first round.
            if batch < self._anim_batch_size:
                batch = self._anim_batch_size

            if not ok:
                logger.warning(f"anim batch failed: {self.last_error}")
                time.sleep(0.5)
                continue

            m = _BATCH_MS_RE.search(stdout or "")
            if m:
                batch_ms = int(m.group(1))
                count = int(m.group(2))
                self._anim_fps = (count / (batch_ms / 1000.0)) if batch_ms else 0.0
            self._anim_frame += batch
            self._pace(t0, batch)

            # Update preview for the LAST frame of the just-rendered batch (≤2/s).
            self.push_count += 1  # tick the frontend's preview refresh
            if time.time() - getattr(self, "_last_preview_ts", 0) < 0.5:
                continue
            self._last_preview_ts = time.time()
            try:
                preview = renderer.render_animation_frame(
                    mode=mode, frame_num=self._anim_frame - 1,
                    speed=speed, brightness=brightness,
                )
                if self._anim_overlay is not None:
                    preview = self._composite_preview(preview, self._anim_overlay)
                self.last_image = preview
            except Exception:
                pass

            logger.debug(
                f"anim batch {mode}: frames {start_frame}..{self._anim_frame - 1} "
                f"in {int(elapsed * 1000)}ms (fps≈{self._anim_fps:.1f})"
            )

    @staticmethod
    def _composite_preview(base_rgb, overlay_rgba):
        """Pi-side overlay composite, only used to keep /api/preview accurate."""
        if overlay_rgba.size != base_rgb.size:
            overlay_rgba = overlay_rgba.resize(base_rgb.size, Image.NEAREST)
        out = base_rgb.convert("RGBA")
        out.alpha_composite(overlay_rgba)
        return out.convert("RGB")

    # ── overlay (text on animation) ───────────────────────

    def set_overlay(self, overlay_rgba):
        """Standalone overlay set, when not starting an animation right after."""
        with self._lock:
            self._ensure_animator_locked()
            self._set_overlay_locked(overlay_rgba)

    def _upload_explode_pixels_locked(self, text, color):
        """Render text on Pi, pack opaque pixels (x,y,R,G,B), upload to Pico."""
        from .renderer import Renderer
        from pathlib import Path as _P
        img = Renderer().render_text(
            text=text or "", color=list(color), brightness=100,
        ).convert("RGB")
        px = img.load()
        buf = bytearray()
        for y in range(MATRIX_HEIGHT):
            for x in range(MATRIX_WIDTH):
                r, g, b = px[x, y]
                if r > 5 or g > 5 or b > 5:
                    buf.extend([x, y, r, g, b])
        if not buf:
            return
        self._ensure_tmpdir()
        path = _P(self._tmpdir) / "explode.px"
        path.write_bytes(bytes(buf))
        self._run_mpremote_locked([
            "cp", str(path), ":explode.px",
            "+", "exec", "import animator; animator.set_explode_pixels('explode.px')",
        ])
        logger.info(f"Uploaded {len(buf) // 5} explode pixels for {text!r}")

    def _set_overlay_locked(self, overlay_rgba):
        if overlay_rgba is None:
            if self._last_overlay_hash is None:
                return  # already off — nothing to do
            self._run_mpremote_locked(["exec", "import animator; animator.set_overlay(None)"])
            self._last_overlay_hash = None
            return

        rgba = overlay_rgba.resize((MATRIX_WIDTH, MATRIX_HEIGHT)).convert("RGBA")
        wire_bytes = rgba.tobytes()

        # Skip the 16KB USB upload if the overlay didn't actually change.
        h = hashlib.sha1(wire_bytes).digest()
        if h == self._last_overlay_hash:
            return

        self._ensure_tmpdir()
        ov_path = Path(self._tmpdir) / "overlay.raw"
        ov_path.write_bytes(wire_bytes)
        ok = self._run_mpremote_locked([
            "cp", str(ov_path), ":overlay.raw",
            "+", "exec", "import animator; animator.set_overlay('overlay.raw')",
        ])
        if ok:
            self._last_overlay_hash = h

    # ── mpremote plumbing ─────────────────────────────────

    def reset_pico(self):
        """Force a soft reset of the Pico (clears animator module + Interstate75)."""
        self.stop_animation()
        with self._lock:
            if self._link is not None:
                try:
                    self._link.soft_reset()
                    self._animator_uploaded = False
                    self._last_overlay_hash = None
                    logger.warning("Pico soft-reset (link)")
                    return True
                except Exception as e:
                    self._link.close()
                    logger.error(f"Pico reset failed (link): {e}")
                    return False
            try:
                result = subprocess.run(
                    [*self._mpremote, "soft-reset"],
                    capture_output=True, text=True, timeout=10,
                )
                logger.warning(
                    f"Pico soft-reset: rc={result.returncode} stderr={result.stderr.strip()!r}"
                )
                self._animator_uploaded = False  # force re-cp next push
                self._last_overlay_hash = None   # Pico FS wiped — overlay too
                return result.returncode == 0
            except Exception as e:
                logger.error(f"Pico reset failed: {e}")
                return False

    def _ensure_animator_locked(self):
        """First-use bootstrap: soft-reset the Pico, upload animator.py, import it.

        The soft-reset is critical — without it, any pre-existing REPL state
        (e.g., an old Interstate75 instance from a previous service run) will
        collide with the animator module's hardware init, locking up the PIO.
        """
        if self._animator_uploaded:
            return
        if not ANIMATOR_FILE.exists():
            logger.error(f"animator.py not found at {ANIMATOR_FILE}")
            return
        if self._link is not None:
            return self._ensure_animator_link_locked()
        try:
            # 1) Soft-reset to guarantee a clean MicroPython state.
            r = subprocess.run(
                [*self._mpremote, "soft-reset"],
                capture_output=True, text=True, timeout=10,
            )
            if r.returncode != 0:
                logger.warning(f"Pico soft-reset rc={r.returncode}: {r.stderr.strip()}")
            time.sleep(0.5)  # let the Pico re-enumerate

            # 2) Upload animator.py.
            r = subprocess.run(
                [*self._mpremote, "resume", "cp", str(ANIMATOR_FILE), ":animator.py"],
                capture_output=True, text=True, timeout=15,
            )
            if r.returncode != 0:
                logger.error(
                    f"animator.py upload failed: rc={r.returncode} stderr={r.stderr.strip()}"
                )
                return

            # 3) First import — runs the module's top-level Interstate75 init.
            r = subprocess.run(
                [*self._mpremote, "resume", "exec", _BOOT_CODE],
                capture_output=True, text=True, timeout=20,
            )
            if r.returncode != 0:
                logger.error(f"animator boot failed: {r.stderr.strip()}")
                return
            self._animator_uploaded = True
            logger.info("animator.py uploaded + booted on Pico")

            # 4) Caps probe — quais modos nativos o firmware oferece (spec §4.5).
            #    Firmware novo nunca é obrigatório: sem cap, engine usa fallback.
            r = subprocess.run(
                [*self._mpremote, "resume", "exec",
                 "import animator as _a; print('CAPS', "
                 "hasattr(_a,'set_announcement_json'), "
                 "hasattr(_a,'set_alarm'), "
                 "hasattr(_a,'set_digest_json'))"],
                capture_output=True, text=True, timeout=15,
            )
            caps = set()
            m = re.search(r"CAPS\s+(True|False)\s+(True|False)\s+(True|False)",
                          r.stdout or "")
            if m:
                if m.group(1) == "True":
                    caps.add("announcement")
                if m.group(2) == "True":
                    caps.add("alarm")
                if m.group(3) == "True":
                    caps.add("digest")
            self.caps = caps
            logger.info(f"Pico caps: {sorted(caps) or '(fallback chain only)'}")
        except subprocess.TimeoutExpired:
            logger.error("animator bootstrap timed out — Pico may be hung; try /api/reset")
        except Exception as e:
            logger.error(f"animator bootstrap failed: {e}")

    _CAPS_CODE = ("import animator as _a; print('CAPS', "
                  "hasattr(_a,'set_announcement_json'), "
                  "hasattr(_a,'set_alarm'), "
                  "hasattr(_a,'set_digest_json'))")

    def _parse_caps(self, stdout):
        caps = set()
        m = re.search(r"CAPS\s+(True|False)\s+(True|False)\s+(True|False)", stdout or "")
        if m:
            for flag, name in zip(m.groups(), ("announcement", "alarm", "digest")):
                if flag == "True":
                    caps.add(name)
        return caps

    def _ensure_animator_link_locked(self):
        """Bootstrap pela serial persistente: soft-reset, upload, import, caps."""
        try:
            self._link.soft_reset()
            ok, err = self._link.put(ANIMATOR_FILE, "animator.py")
            if not ok:
                logger.error(f"animator.py upload failed (link): {err}")
                return
            ok, _, err = self._link.exec(_BOOT_CODE, timeout=20)
            if not ok:
                logger.error(f"animator boot failed (link): {err[-300:]}")
                return
            self._animator_uploaded = True
            logger.info("animator.py uploaded + booted on Pico (serial persistente)")
            ok, out, _ = self._link.exec(self._CAPS_CODE, timeout=15)
            self.caps = self._parse_caps(out)
            logger.info(f"Pico caps: {sorted(self.caps) or '(fallback chain only)'}")
        except Exception as e:
            self._link.close()
            logger.error(f"animator bootstrap failed (link): {e}")

    def _run_mpremote_locked(self, args, parse_frame=False, timeout=20):
        """Run `mpremote resume <args>` while holding self._lock."""
        ok, stdout, _ = self._run_mpremote_capture_locked(args, timeout=timeout)
        if parse_frame and stdout:
            m = _FRAME_MS_RE.search(stdout)
            self.last_frame_ms = int(m.group(1)) if m else None
        return ok

    def _run_mpremote_capture_locked(self, args, timeout=20):
        """Run mpremote with resume; return (ok, stdout, stderr).

        Com PicoLink, `exec` e `cp` (inclusive encadeados com "+") vão pela
        serial persistente; qualquer outro comando cai no subprocess."""
        if self._link is not None:
            steps, cur = [], []
            for a in args:
                if a == "+":
                    steps.append(cur); cur = []
                else:
                    cur.append(a)
            steps.append(cur)
            if all(st and st[0] in ("exec", "cp") for st in steps):
                return self._run_link_steps(steps, timeout)
            self._link.close()  # libera a serial para o subprocess
        return self._run_subprocess_capture(args, timeout)

    def _run_link_steps(self, steps, timeout):
        outs = []
        for st in steps:
            if st[0] == "cp":
                ok, err = self._link.put(st[1], st[2].lstrip(":"))
                if not ok:
                    self.last_error = f"link cp: {err}"
                    logger.error(self.last_error)
                    return False, "", err
                continue
            ok, out, err = self._link.exec(st[1], timeout=timeout)
            outs.append(out)
            if not ok:
                self.last_error = f"link exec: {err[-300:]}"
                logger.error(self.last_error)
                return False, "\n".join(outs), err
        self.last_error = None
        return True, "\n".join(outs), ""

    def _run_subprocess_capture(self, args, timeout=20):
        cmd = [*self._mpremote, "resume"] + args
        try:
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
            stdout = (result.stdout or "").strip()
            stderr = (result.stderr or "").strip()
            if result.returncode != 0:
                self.last_error = f"mpremote rc={result.returncode}: {stderr or stdout}"
                logger.error(self.last_error)
                return False, stdout, stderr
            if stderr:
                logger.warning(f"mpremote stderr (rc=0): {stderr}")
            self.last_error = None
            return True, stdout, stderr
        except subprocess.TimeoutExpired:
            self.last_error = f"mpremote timed out ({timeout}s)"
            logger.error(self.last_error)
            return False, "", ""
        except FileNotFoundError as e:
            self.last_error = f"mpremote not found: {e}"
            logger.error(self.last_error)
            return False, "", ""

    # ── preview helper for /api/preview ───────────────────

    def preview_png_bytes(self, scale=8):
        if self.last_image is None:
            blank = Image.new(
                "RGB",
                (MATRIX_WIDTH * scale, MATRIX_HEIGHT * scale),
                (20, 20, 25),
            )
            buf = io.BytesIO()
            blank.save(buf, format="PNG")
            return buf.getvalue()
        big = self.last_image.resize(
            (MATRIX_WIDTH * scale, MATRIX_HEIGHT * scale),
            Image.NEAREST,
        )
        buf = io.BytesIO()
        big.save(buf, format="PNG")
        return buf.getvalue()


class MockDisplay:
    """Hardware-free Display stub.

    Implements the same public interface as Display so the server split
    smoke-tests on dev machines without a Pico on USB. No subprocess calls,
    no threads — animation state is a flag.

    Default unless the user passes --device.
    """

    def __init__(self):
        self._animating = False
        self._anim_mode = None
        self._anim_fps = 0.0
        # sem firmware novo — engine exerce os fallbacks. LED_MOCK_CAPS=1 finge o
        # firmware v3 (digest/announcement/alarm) p/ testar a web com o espelho.
        import os as _os
        self.caps = ({"alarm", "announcement", "digest"}
                     if _os.environ.get("LED_MOCK_CAPS", "1") == "1" else set())
        self.last_image = None
        self.last_push_ms = None
        self.last_frame_ms = None
        self.last_error = None
        self.push_count = 0
        self.error_count = 0
        logger.info("MockDisplay active — no hardware calls will be made")

    @property
    def avg_push_time(self):
        # Real Display returns 3.0s when cold (api.py:125). Mirror that.
        return 3.0

    @property
    def is_animating(self):
        return self._animating

    def status_dict(self):
        return {
            "push_count": self.push_count,
            "error_count": self.error_count,
            "last_push_ms": self.last_push_ms,
            "last_frame_ms": self.last_frame_ms,
            "last_error": self.last_error,
            "avg_push_ms": int(self.avg_push_time * 1000),
            "animating": self._animating,
            "anim_mode": self._anim_mode if self._animating else None,
            "anim_fps": round(self._anim_fps, 1) if self._animating else 0.0,
        }

    def push_image(self, pil_image, cap=True, hold=False):
        self.last_image = pil_image
        self.push_count += 1
        self.last_push_ms = 1
        self._animating = hold
        self._anim_mode = "photo" if hold else None
        return True

    def push_raw_bytes(self, rgb_bytes):
        self.push_count += 1
        self.last_push_ms = 1
        return True

    def clear(self):
        self.last_image = None
        self._animating = False
        self._anim_mode = None

    def start_animation(self, mode, speed=0.05, brightness=70, overlay_rgba=None):
        self._animating = True
        self._anim_mode = mode
        self._anim_fps = 30.0
        return None

    def start_text_fx(self, effect, text, color, brightness=70):
        self._animating = True
        self._anim_mode = f"text:{effect}"
        self._anim_fps = 12.0
        return None

    def start_dual_status(self, mrr, count, color, count_color, brightness):
        self._animating = True
        self._anim_mode = "dual_status"

    def start_kpi_clock(self, label, value, amount, color, bar_pct, brightness):
        self._animating = True
        self._anim_mode = "kpi_clock"
        self._anim_fps = 15.0
        return None

    def start_announcement(self, cfg):
        self._animating = True
        self._anim_mode = "announcement"
        self._anim_fps = 60.0
        return None

    def start_alarm(self, line1, line2, strobe_ms=4000, latch_ms=8000, brightness=100):
        self._animating = True
        self._anim_mode = "alarm"
        self._anim_fps = 60.0
        return None

    def start_digest(self, cfg):
        self._animating = True
        self._anim_mode = "digest"
        self._anim_fps = 60.0
        return None

    def update_digest(self, cfg):
        return True

    def stop_animation(self):
        self._animating = False

    def set_overlay(self, overlay_rgba):
        # Real Display composites the overlay on subsequent animation frames.
        # Mock just remembers the most recent one for preview parity.
        return None

    def reset_pico(self):
        self._animating = False
        self._anim_mode = None
        self.last_image = None

    def preview_png_bytes(self, scale=8):
        if self.last_image is None:
            blank = Image.new(
                "RGB",
                (MATRIX_WIDTH * scale, MATRIX_HEIGHT * scale),
                (20, 20, 25),
            )
            buf = io.BytesIO()
            blank.save(buf, format="PNG")
            return buf.getvalue()
        big = self.last_image.resize(
            (MATRIX_WIDTH * scale, MATRIX_HEIGHT * scale),
            Image.NEAREST,
        )
        buf = io.BytesIO()
        big.save(buf, format="PNG")
        return buf.getvalue()
