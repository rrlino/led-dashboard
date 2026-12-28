# animator.py — runs on the Pico (RP2040) over mpremote-resume.
#
# Owns the Interstate75 hardware singleton + a render buffer + an
# optional RGBA overlay (used for "text on top of animation").
#
# Pi calls into here three ways:
#   import animator                         # idempotent — inits hardware once
#   animator.render_raw('image.raw')        # static frame
#   animator.set_overlay('overlay.raw' or None)
#   animator.run_batch(mode, start, count, speed, brightness)
#
# Color convention: create_pen(R, G, B) — no swap needed on this panel.

from interstate75 import Interstate75, DISPLAY_INTERSTATE75_64X64
import time
import math

_c = Interstate75(display=DISPLAY_INTERSTATE75_64X64, stb_invert=False, panel_type=Interstate75.PANEL_GENERIC)
_g = _c.display
_W, _H = _g.get_bounds()
_overlay = None  # bytes, len = _W * _H * 4 (RGBA), or None

# Per-mode persistent state. Stateful modes (matrix) keep state here and get
# reset when run_batch sees start_frame == 0 (i.e. a fresh start_animation()).
_matrix_cols = None
_RAIN_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789@#$"


# Precomputed 256-step hue palette — generated once at module init.
def _build_palette():
    pal = []
    for i in range(256):
        h6 = (i / 256.0) * 6.0
        idx = int(h6)
        f = h6 - idx
        idx = idx % 6
        if idx == 0:
            r, g, b = 1.0, f, 0.0
        elif idx == 1:
            r, g, b = 1.0 - f, 1.0, 0.0
        elif idx == 2:
            r, g, b = 0.0, 1.0, f
        elif idx == 3:
            r, g, b = 0.0, 1.0 - f, 1.0
        elif idx == 4:
            r, g, b = f, 0.0, 1.0
        else:
            r, g, b = 1.0, 0.0, 1.0 - f
        pal.append((int(r * 255), int(g * 255), int(b * 255)))
    return pal


_PALETTE = _build_palette()

# Precomputed (x/W * 256) and (y/H * 256) tables — replace divisions per pixel.
_XHUE = [int((x / _W) * 256) for x in range(_W)]
_YHUE = [int((y / _H) * 256) for y in range(_H)]


def render_raw(path='image.raw'):
    """Read raw RGB bytes from Pi and push to panel (pass-through)."""
    with open(path, 'rb') as f:
        draw_rgb(f.read())


def draw_rgb(d):
    if len(d) != _W * _H * 3:
        raise ValueError('incomplete RGB frame')
    t0 = time.ticks_ms()
    o = 0
    for y in range(_H):
        for x in range(_W):
            _g.set_pen(_g.create_pen(d[o], d[o + 1], d[o + 2]))
            _g.pixel(x, y)
            o += 3
    _c.update()
    print('FRAME_MS', time.ticks_diff(time.ticks_ms(), t0))


def set_photo(encoded, expected):
    import ubinascii, hashlib
    import deflate, io
    with deflate.DeflateIO(io.BytesIO(ubinascii.a2b_base64(encoded)), deflate.ZLIB) as stream:
        frame = stream.read()
    draw_rgb(frame)
    actual = ubinascii.hexlify(hashlib.sha256(memoryview(_g)).digest()).decode()
    if actual != expected:
        raise ValueError('photo framebuffer checksum mismatch')
    print('PHOTO_OK', actual)


def run_photo(start_frame, count, brightness):
    # Keep the static frame on the same update cadence as other native modes.
    for _ in range(count):
        _c.update()
        time.sleep_ms(25)


def set_overlay(path):
    """Load an RGBA overlay (text mask) from a file on the Pico FS."""
    global _overlay
    if path is None or path == '':
        _overlay = None
        print('OVERLAY_OFF')
        return
    with open(path, 'rb') as f:
        _overlay = f.read()
    print('OVERLAY_ON', len(_overlay))


def clear_overlay():
    global _overlay
    _overlay = None


# ── Per-pixel generators (all return RGB tuples 0..255) ──────────

def _hsv(h, s, v):
    if s == 0:
        i = int(v * 255)
        return i, i, i
    h6 = (h % 1.0) * 6.0
    i = int(h6)
    f = h6 - i
    p = v * (1.0 - s)
    q = v * (1.0 - f * s)
    t = v * (1.0 - (1.0 - f) * s)
    i = i % 6
    if i == 0:
        r, g, b = v, t, p
    elif i == 1:
        r, g, b = q, v, p
    elif i == 2:
        r, g, b = p, v, t
    elif i == 3:
        r, g, b = p, q, v
    elif i == 4:
        r, g, b = t, p, v
    else:
        r, g, b = v, p, q
    return int(r * 255), int(g * 255), int(b * 255)


def _rainbow_px(x, y, frame, speed):
    h = (x / _W + y / _H + frame * speed) % 1.0
    return _hsv(h, 1.0, 1.0)


def _fire_px(x, y, frame, speed):
    heat = 1.0 - y / _H
    if heat < 0:
        heat = 0.0
    heat = heat * (0.7 + 0.3 * math.sin(x * 0.3 + frame * 0.15))
    r = int(heat * 255)
    g = int(heat * 120)
    b = int(heat * 20)
    if r > 255:
        r = 255
    if g > 255:
        g = 255
    if b > 255:
        b = 255
    if r < 0:
        r = 0
    if g < 0:
        g = 0
    if b < 0:
        b = 0
    return r, g, b


def _solid_px(x, y, frame, speed):
    h = (frame * speed * 0.5) % 1.0
    return _hsv(h, 0.8, 0.6)


def _diag_px(x, y, frame, speed):
    stripe = (x + y + int(frame * speed * 20)) % 16
    if stripe < 8:
        h = ((x + y) / (_W + _H) + frame * speed) % 1.0
        return _hsv(h, 0.8, 0.8)
    return 0, 0, 0


def _heartbeat_px(x, y, frame, speed):
    pulse = abs(math.sin(frame * 0.3))
    beat = math.sin(frame * 0.8)
    if beat > 0.8:
        pulse = 1.0
    elif beat > 0.5:
        pulse = 0.6
    cx, cy = _W // 2, _H // 2
    dx, dy = x - cx, y - cy
    dist = (dx * dx + dy * dy) ** 0.5
    if cx == 0:
        intensity = 0.0
    else:
        intensity = (1.0 - dist / cx) * pulse
    if intensity < 0:
        intensity = 0.0
    return int(intensity * 255), int(intensity * 40), int(intensity * 60)


def _sparkle_px(x, y, frame, speed):
    h = (x * 73856093) ^ (y * 19349663) ^ (frame * 83492791)
    h = h & 0xFFFFFFFF
    h = (h ^ (h >> 13)) & 0xFFFFFFFF
    h = (h * 1274126177) & 0xFFFFFFFF
    if (h & 0xFF) < 8:
        v = 120 + ((h >> 8) & 0x7F)
        return v, v, v
    return 0, 0, 0


_MODES = {
    "rainbow": _rainbow_px,
    "fire": _fire_px,
    "solid": _solid_px,
    "diagonal_stripes": _diag_px,
    "heartbeat": _heartbeat_px,
    "sparkle": _sparkle_px,
}


# ── Matrix rain (stateful) ───────────────────────────────────

def _init_matrix():
    import random
    global _matrix_cols
    cols = []
    for i in range(_W // 6):
        cols.append([
            i * 6,
            random.randint(-_H, 0),
            random.randint(1, 3),
            random.randint(4, 10),
        ])
    _matrix_cols = cols


def _render_matrix(b_pct):
    import random
    if _matrix_cols is None:
        _init_matrix()

    set_pen   = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text

    set_pen(create_pen(0, 4, 0))
    _g.clear()

    head_r = (180 * b_pct) // 100
    head_w = (255 * b_pct) // 100
    trail_max = (180 * b_pct) // 100

    rl = len(_RAIN_CHARS)
    for col in _matrix_cols:
        x = col[0]
        col[1] += col[2]
        if col[1] > _H + 20:
            col[1] = -10
            col[2] = random.randint(1, 3)
            col[3] = random.randint(4, 10)
        head_y = col[1]
        trail_len = col[3]

        for t in range(trail_len):
            cy = head_y - t * 6
            if cy < 0 or cy >= _H:
                continue
            if t == 0:
                set_pen(create_pen(head_w // 3, head_w, head_w // 3))
            else:
                fade_q = 10 - (t * 10) // trail_len
                if fade_q < 2:
                    fade_q = 2
                green = (trail_max * fade_q) // 10
                set_pen(create_pen(0, green, 0))
            ch = _RAIN_CHARS[random.randint(0, rl - 1)]
            draw_text(ch, x, cy, -1, 1)


def _apply_overlay(b_pct):
    """Composite the RGBA overlay (text mask) on top of the current framebuffer.

    Overlay bytes are [R, G, B, A] from Pi (no swap).
    """
    ov = _overlay
    if ov is None:
        return
    W = _W
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    pixel = _g.pixel
    for y in range(_H):
        yoff = y * W * 4
        for x in range(W):
            oi = yoff + x * 4
            if ov[oi + 3] > 0:
                r = (ov[oi]     * b_pct) // 100
                g = (ov[oi + 1] * b_pct) // 100
                b = (ov[oi + 2] * b_pct) // 100
                set_pen(create_pen(r, g, b))
                pixel(x, y)


# ── Text effects (Pico-side) ─────────────────────────────────

def _render_wave(text, frame, color_r, color_g, color_b, b_pct):
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text
    pal = _PALETTE

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    n = len(text)
    text_w = n * 6
    x0 = (_W - text_w) // 2
    if x0 < 0:
        x0 = 0

    base_y = (_H - 8) // 2
    f = frame * 0.4
    base_hue = int(frame * 0.05 * 256)
    for i in range(n):
        wave = int(math.sin(i * 0.8 + f) * 6.0)
        cr, cg, cb_ = pal[(base_hue + int(i * 25.6)) & 0xFF]
        cr = (cr * b_pct) // 100
        cg = (cg * b_pct) // 100
        cb_ = (cb_ * b_pct) // 100
        set_pen(create_pen(cr, cg, cb_))
        draw_text(text[i], x0 + i * 6, base_y + wave, -1, 1)


def _render_bounce(text, frame, color_r, color_g, color_b, b_pct):
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    pr = (color_r * b_pct) // 100
    pg = (color_g * b_pct) // 100
    pb = (color_b * b_pct) // 100
    set_pen(create_pen(pr, pg, pb))

    n = len(text)
    text_w = n * 6
    x0 = max(0, (_W - text_w) // 2)
    bounce = int(abs(math.sin(frame * 0.3)) * 10)
    base_y = (_H - 8) // 2 - bounce
    draw_text(text, x0, base_y, -1, 1)


def _render_typewriter(text, frame, color_r, color_g, color_b, b_pct):
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    pr = (color_r * b_pct) // 100
    pg = (color_g * b_pct) // 100
    pb = (color_b * b_pct) // 100
    set_pen(create_pen(pr, pg, pb))

    n = len(text)
    text_w = n * 6
    x0 = max(0, (_W - text_w) // 2)
    base_y = (_H - 8) // 2

    chars_shown = min(frame, n)
    visible = text[:chars_shown]
    if visible:
        draw_text(visible, x0, base_y, -1, 1)

    if chars_shown < n and (frame % 4) < 2:
        cx = x0 + chars_shown * 6
        for dx in range(2):
            for dy in range(6):
                _g.pixel(cx + dx, base_y + 1 + dy)


def _render_flash(text, frame, color_r, color_g, color_b, b_pct):
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    on = (frame % 4) < 2
    if not on:
        return

    pr = (color_r * b_pct) // 100
    pg = (color_g * b_pct) // 100
    pb = (color_b * b_pct) // 100
    set_pen(create_pen(pr, pg, pb))

    n = len(text)
    text_w = n * 6
    x0 = max(0, (_W - text_w) // 2)
    base_y = (_H - 8) // 2
    draw_text(text, x0, base_y, -1, 1)


def _render_scanner(text, frame, color_r, color_g, color_b, b_pct):
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    pr = (color_r * b_pct) // 100
    pg = (color_g * b_pct) // 100
    pb = (color_b * b_pct) // 100

    n = len(text)
    text_w = n * 6
    x0 = max(0, (_W - text_w) // 2)
    base_y = (_H - 8) // 2

    scan_x = int((frame % 24) / 24.0 * _W)

    set_pen(create_pen(pr, pg, pb))
    for i in range(n):
        cx = x0 + i * 6
        if cx + 6 <= scan_x:
            draw_text(text[i], cx, base_y, -1, 1)
        elif cx <= scan_x:
            draw_text(text[i], cx, base_y, -1, 1)

    set_pen(create_pen(255, 0, 120))
    for sy in range(_H):
        _g.pixel(scan_x, sy)


def _render_rain(text, frame, color_r, color_g, color_b, b_pct):
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    n = len(text)
    text_w = n * 6
    base_x = max(0, (_W - text_w) // 2)
    base_y = (_H - 8) // 2

    pr = (color_r * b_pct) // 100
    pg = (color_g * b_pct) // 100
    pb = (color_b * b_pct) // 100

    for i in range(n):
        cf = frame - i * 2
        if cf < 0:
            continue
        ch_x = base_x + i * 6
        if cf >= 3:
            set_pen(create_pen(pr, pg, pb))
            draw_text(text[i], ch_x, base_y, -1, 1)
        else:
            fall_y = base_y - (3 - cf) * 8
            div = 4 - cf
            set_pen(create_pen(pr // div, pg // div, pb // div))
            draw_text(text[i], ch_x, fall_y, -1, 1)


def _render_scroll(text, frame, color_r, color_g, color_b, b_pct):
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text
    SCROLL_SPEED = 2

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    pr = (color_r * b_pct) // 100
    pg = (color_g * b_pct) // 100
    pb = (color_b * b_pct) // 100
    set_pen(create_pen(pr, pg, pb))

    char_w = 12
    text_w = len(text) * char_w
    cycle = _W + text_w
    offset = _W - (frame * SCROLL_SPEED) % cycle

    base_y = (_H - 16) // 2
    draw_text(text, offset, base_y, -1, 2)


def _render_zoom(text, frame, color_r, color_g, color_b, b_pct):
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    pr = (color_r * b_pct) // 100
    pg = (color_g * b_pct) // 100
    pb = (color_b * b_pct) // 100
    set_pen(create_pen(pr, pg, pb))

    if frame < 2:
        scale = 1
    elif frame < 4:
        scale = 2
    else:
        scale = 3

    char_w = 6 * scale
    char_h = 8 * scale
    text_w = len(text) * char_w
    if text_w > _W:
        scale = max(1, _W // (len(text) * 6))
        char_w = 6 * scale
        char_h = 8 * scale
        text_w = len(text) * char_w

    x = max(0, (_W - text_w) // 2)
    y = max(0, (_H - char_h) // 2)
    draw_text(text, x, y, -1, scale)


def _render_word_by_word(text, frame, color_r, color_g, color_b, b_pct):
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    words = text.split()
    if not words:
        return

    # ~0.6s per word at 30fps — readable but not sluggish.
    FRAMES_PER_WORD = 18
    word = words[(frame // FRAMES_PER_WORD) % len(words)]

    pr = (color_r * b_pct) // 100
    pg = (color_g * b_pct) // 100
    pb = (color_b * b_pct) // 100
    set_pen(create_pen(pr, pg, pb))

    # Auto-fit the single word to the biggest scale that fits. Start at 8
    # (max for vertical: 8*scale <= _H), then shrink horizontally if needed —
    # mirrors _render_zoom's text_w > _W fallback.
    scale = 8
    text_w = len(word) * 6 * scale
    if text_w > _W:
        scale = max(1, _W // (len(word) * 6))
    char_w = 6 * scale
    char_h = 8 * scale
    text_w = len(word) * char_w

    x = max(0, (_W - text_w) // 2)
    y = max(0, (_H - char_h) // 2)
    draw_text(word, x, y, -1, scale)


def _render_glitch(text, frame, color_r, color_g, color_b, b_pct):
    import random
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    pr = (color_r * b_pct) // 100
    pg = (color_g * b_pct) // 100
    pb = (color_b * b_pct) // 100

    text_w = len(text) * 6
    base_x = max(0, (_W - text_w) // 2)
    base_y = (_H - 8) // 2

    set_pen(create_pen(pr, pg, pb))
    draw_text(text, base_x, base_y, -1, 1)

    if (frame % 4) < 2:
        random.seed(frame)
        set_pen(create_pen(pr // 3, pg // 2, pb))
        for _ in range(2):
            shift = random.randint(-8, 8)
            y_off = random.randint(-3, 3)
            draw_text(text, base_x + shift, base_y + y_off, -1, 1)


# ── Explode ──────────────────────────────────────────────────
# Pi renders the text once via PIL, sends the opaque pixels (x, y, R, G, B)
# as a small (~150-byte) one-shot upload.

_explode_pixels = None  # bytes, packed (x, y, R, G, B) per pixel


def set_explode_pixels(path):
    global _explode_pixels
    if path is None or path == "":
        _explode_pixels = None
        print("EXPLODE_PX_OFF")
        return
    try:
        with open(path, "rb") as f:
            _explode_pixels = f.read()
        print("EXPLODE_PX_ON", len(_explode_pixels) // 5)
    except OSError:
        _explode_pixels = None
        print("EXPLODE_PX_OFF")


def _render_explode_frame(frame, b_pct):
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    pixel = _g.pixel

    set_pen(create_pen(0, 0, 0))
    _g.clear()

    data = _explode_pixels
    if data is None or len(data) < 5:
        return

    if frame < 4:
        scatter = 0
        fade = 100
    else:
        scatter = (frame - 4) * 3
        fade = 100 - (frame - 4) * 15
        if fade <= 0:
            return

    n = len(data) // 5
    cx = _W // 2
    cy = _H // 2
    bf_num = b_pct * fade

    for i in range(n):
        o = i * 5
        x = data[o]
        y = data[o + 1]
        dx = x - cx
        dy = y - cy
        if scatter == 0:
            nx = x
            ny = y
        else:
            sq = dx * dx + dy * dy
            if sq == 0:
                continue
            dist = int(sq ** 0.5)
            if dist == 0:
                dist = 1
            nx = x + (dx * scatter) // dist
            ny = y + (dy * scatter) // dist
            if nx < 0 or nx >= _W or ny < 0 or ny >= _H:
                continue
        pr = (data[o + 2] * bf_num) // 10000
        pg = (data[o + 3] * bf_num) // 10000
        pb = (data[o + 4] * bf_num) // 10000
        set_pen(create_pen(pr, pg, pb))
        pixel(nx, ny)


def run_explode_step(start_frame, count, brightness):
    b_pct = max(0, min(100, int(brightness)))
    t0 = time.ticks_ms()
    for fi in range(count):
        _render_explode_frame(start_frame + fi, b_pct)
        _c.update()
    ms = time.ticks_diff(time.ticks_ms(), t0)
    print("TEXTFX_MS", ms, "COUNT", count)
    return ms


_TEXT_FX = {
    "wave":       _render_wave,
    "bounce":     _render_bounce,
    "typewriter": _render_typewriter,
    "flash":      _render_flash,
    "scanner":    _render_scanner,
    "rain":       _render_rain,
    "scroll":     _render_scroll,
    "zoom":       _render_zoom,
    "glitch":     _render_glitch,
    "word_by_word": _render_word_by_word,
}


def run_text_fx(effect, text, start_frame, count, color_r, color_g, color_b, brightness):
    """Render `count` frames of a Pico-side text effect.

    Pi sends color as (R, G, B) matching create_pen(R, G, B).
    """
    fn = _TEXT_FX.get(effect)
    if fn is None:
        print('ERR fx', effect)
        return 0
    b_pct = max(0, min(100, int(brightness)))
    t0 = time.ticks_ms()
    for fi in range(count):
        fn(text, start_frame + fi, color_r, color_g, color_b, b_pct)
        _c.update()
    ms = time.ticks_diff(time.ticks_ms(), t0)
    print('TEXTFX_MS', ms, 'COUNT', count)
    return ms


# ── KPI Clock (Pico-side, native fps) ────────────────────────
#
# The Pi uploads the static layout (label, value, amount, color, bar_pct)
# plus a unix-time baseline ONCE via set_kpi_clock(). After that the Pico
# renders every frame autonomously: it computes current time from its own
# time.ticks_ms() counter + the synced baseline, formats dd/MM/yyyy + HH:mm:ss,
# draws everything, and applies the elegant 1 Hz flash by checking
# time.ticks_ms() % 1000 — no USB roundtrip per frame, no panel blanking.
#
# This is why kpi_clock MUST run on the Pico, not via push_image: each
# push_image causes a buffer-swap blank visible as a whole-panel flash.
# Native rendering at Pico fps (≈15–30 fps) makes per-frame _c.update()
# imperceptible — same path as rainbow/matrix/text-fx.

_kpi_clock_cfg = None   # dict: label, value, amount, r, g, b, bar_pct
_pi_sync_ticks = 0      # time.ticks_ms() at sync moment
_pi_sync_sec = 0        # Pi's unix epoch seconds at sync moment


def set_kpi_clock(label, value, amount, color_r, color_g, color_b,
                  bar_pct, pi_unix_sec):
    """Pi calls this once to push layout config + sync the Pico's clock."""
    global _kpi_clock_cfg, _pi_sync_ticks, _pi_sync_sec
    _kpi_clock_cfg = {
        'label': label or '',
        'value': value or '',
        'amount': amount or '',
        'r': int(color_r), 'g': int(color_g), 'b': int(color_b),
        'bar_pct': -1 if bar_pct is None or bar_pct < 0 else max(0, min(100, int(bar_pct))),
    }
    _pi_sync_ticks = time.ticks_ms()
    _pi_sync_sec = int(pi_unix_sec)
    print('KPI_CLOCK_SET')


def _fmt2(n):
    if n < 0:
        n = 0
    if n < 10:
        return '0' + str(n)
    return str(n)


def _fmt4(n):
    if n < 0:
        n = 0
    s = str(n)
    while len(s) < 4:
        s = '0' + s
    return s


def _render_kpi_clock_frame(b_pct):
    """Draw one KPI-with-clock frame. Returns nothing; caller calls _c.update()."""
    cfg = _kpi_clock_cfg
    if cfg is None:
        return

    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text
    pixel = _g.pixel

    # Background
    bg = (2 * b_pct) // 100
    set_pen(create_pen(bg, bg, bg))
    _g.clear()

    r, g, b = cfg['r'], cfg['g'], cfg['b']
    accent_r = (r // 2 * b_pct) // 100
    accent_g = (g // 2 * b_pct) // 100
    accent_b = (b // 2 * b_pct) // 100
    text_r = (r * b_pct) // 100
    text_g = (g * b_pct) // 100
    text_b = (b * b_pct) // 100

    # Label row (dot + text + separator at y=11)
    set_pen(create_pen(accent_r, accent_g, accent_b))
    for dy in range(2, 8):
        for dx in range(2, 8):
            pixel(dx, dy)
    label = cfg['label']
    if len(label) > 10:
        label = label[:10]
    draw_text(label, 10, 2, -1, 1)
    for dx in range(_W):
        pixel(dx, 11)

    # Big value (rows 12-30) — auto-fit scale by length.
    # FIX: cap em 2 — scale 3 (24px) colide com a data em y=32.
    value = cfg['value']
    vlen = len(value)
    if vlen <= 5:
        v_scale = 2
    elif vlen <= 8:
        v_scale = 2
    else:
        v_scale = 1
    char_w = 6 * v_scale
    text_w = vlen * char_w
    if text_w > _W:
        v_scale = max(1, _W // (vlen * 6))
        char_w = 6 * v_scale
        text_w = vlen * char_w
    vx = max(0, (_W - text_w) // 2)
    char_h = 8 * v_scale
    vy = 12 + max(0, (18 - char_h) // 2)
    set_pen(create_pen(text_r, text_g, text_b))
    draw_text(value, vx, vy, -1, v_scale)

    # Compute current time from Pi-synced baseline.
    # _pi_sync_sec is the unix time the Pi sent at sync; elapsed seconds
    # come from the Pico's monotonic ticks_ms counter.
    elapsed_ms = time.ticks_diff(time.ticks_ms(), _pi_sync_ticks)
    if elapsed_ms < 0:
        elapsed_ms = 0
    cur_sec = _pi_sync_sec + elapsed_ms // 1000
    sub_sec_ms = elapsed_ms % 1000
    lt = time.localtime(cur_sec)
    # localtime: (year, month, mday, hour, minute, second, wday, yday)
    year, month, mday = lt[0], lt[1], lt[2]
    hour, minute, second = lt[3], lt[4], lt[5]
    date_str = _fmt2(mday) + '/' + _fmt2(month) + '/' + _fmt4(year)
    time_str = _fmt2(hour) + ':' + _fmt2(minute) + ':' + _fmt2(second)

    # Elegant flash: bright pulse for the first ~180ms of each second,
    # dim for the rest. Contained to the timestamp rows only.
    flash = sub_sec_ms < 180
    if flash:
        ts_r, ts_g, ts_b = text_r, text_g, text_b
    else:
        ts_r, ts_g, ts_b = accent_r, accent_g, accent_b
    set_pen(create_pen(ts_r, ts_g, ts_b))

    # Date row at y=32 (scale=1, 8px tall)
    date_w = len(date_str) * 6
    dx_pos = max(0, (_W - date_w) // 2)
    draw_text(date_str, dx_pos, 32, -1, 1)

    # Time row at y=41 (scale=1, 8px tall)
    time_w = len(time_str) * 6
    tx_pos = max(0, (_W - time_w) // 2)
    draw_text(time_str, tx_pos, 41, -1, 1)

    # Amount at y=50 (dim, same accent color)
    amount = cfg['amount']
    if amount:
        max_chars = _W // 6
        if len(amount) > max_chars:
            amount = amount[:max_chars]
        am_w = len(amount) * 6
        amx = max(0, (_W - am_w) // 2)
        set_pen(create_pen(accent_r, accent_g, accent_b))
        draw_text(amount, amx, 50, -1, 1)

    # Progress bar at y=57-62
    bp = cfg['bar_pct']
    if bp >= 0:
        bar_bg = (15 * b_pct) // 100
        set_pen(create_pen(bar_bg, bar_bg, bar_bg))
        for by in range(57, 62):
            for bx in range(4, _W - 4):
                pixel(bx, by)
        fill_w = ((_W - 8) * bp) // 100
        if fill_w > 0:
            set_pen(create_pen(accent_r, accent_g, accent_b))
            for by in range(57, 62):
                for bx in range(4, 4 + fill_w):
                    pixel(bx, by)


def run_kpi_clock(start_frame, count, brightness):
    """Render `count` frames of the KPI clock. Reads the Pico's own clock
    each frame — no per-frame USB traffic from the Pi."""
    b_pct = max(0, min(100, int(brightness)))
    t0 = time.ticks_ms()
    for fi in range(count):
        _render_kpi_clock_frame(b_pct)
        _c.update()
    ms = time.ticks_diff(time.ticks_ms(), t0)
    print('TEXTFX_MS', ms, 'COUNT', count)
    return ms


# ── Duplo Status (Pico-side, native fps) ────────────────
#
# Two big bold numbers (MRR top, customer count bottom) with a flashing
# timestamp centered between them. Same Pico-native architecture as
# kpi_clock: Pi uploads layout config + a time baseline once via
# set_dual_status(), Pico renders every frame from its own ticking
# clock. No per-frame USB framebuffer push = no panel blanking.
#
# Layout (64x64, custom 5x7 font, no separators):
#   rows  0-23: MRR   scale 3 (21px tall) centered, mrr_color
#   rows 24-31: date  scale 1 ( 7px tall) centered, mrr_color (NO flash)
#   rows 32-39: time  scale 1 ( 7px tall) centered, FLASHES (~1Hz pulse)
#   rows 40-63: count scale 3 (21px tall) centered, count_color
#
# Font: custom 5x7 bitmap (HD44780-style) drawn pixel-by-pixel. Clearly
# distinct from the Pico's built-in 8x8 — narrower, cleaner, more "LCD".
# Chars not in the font fall back to the built-in.

_BC_FONT_W = 5
_BC_FONT_H = 7
_BC_FONT_ADVANCE = 6  # 5px glyph + 1px gap

_BC_FONT = {
    '0': (0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110),
    '1': (0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110),
    '2': (0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111),
    '3': (0b11111, 0b00010, 0b00100, 0b00010, 0b00001, 0b10001, 0b01110),
    '4': (0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010),
    '5': (0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110),
    '6': (0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110),
    '7': (0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000),
    '8': (0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110),
    '9': (0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100),
    ':': (0b00000, 0b00100, 0b00000, 0b00000, 0b00000, 0b00100, 0b00000),
    '/': (0b00001, 0b00010, 0b00010, 0b00100, 0b01000, 0b01000, 0b10000),
    '.': (0, 0, 0, 0, 0, 0, 0b10000),
    '-': (0b00000, 0b00000, 0b00000, 0b01110, 0b00000, 0b00000, 0b00000),
    '+': (0b00000, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0b00000),
    '%': (0b11001, 0b11010, 0b00100, 0b01000, 0b10000, 0b01011, 0b10011),
    ',': (0b00000, 0b00000, 0b00000, 0b01100, 0b01100, 0b00100, 0b01000),
    ' ': (0b00000, 0b00000, 0b00000, 0b00000, 0b00000, 0b00000, 0b00000),
    'k': (0b10000, 0b10000, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010),
    'K': (0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001),
    'M': (0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001),
    'R': (0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001),
    'S': (0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110),
    '$': (0b00100, 0b01110, 0b10101, 0b11100, 0b00111, 0b10101, 0b01000),
    # v3.5: glyphs do herald de alerta (warn) e de resolvido
    '!': (0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00000, 0b00100),
    '\u2713': (0b00000, 0b00001, 0b00001, 0b00010, 0b10010, 0b10100, 0b01000),  # ✓
}

_bc_status_cfg = None   # dict: mrr (str), count (str), 6 color components
_bc_sync_ticks = 0
_bc_sync_sec = 0


def set_dual_status(mrr, count,
                          mrr_r, mrr_g, mrr_b,
                          count_r, count_g, count_b,
                          pi_unix_sec):
    """Pi calls this once to push layout config + sync the Pico's clock."""
    global _bc_status_cfg, _bc_sync_ticks, _bc_sync_sec
    _bc_status_cfg = {
        'mrr': mrr or '',
        'count': count or '',
        'mrr_r': int(mrr_r), 'mrr_g': int(mrr_g), 'mrr_b': int(mrr_b),
        'count_r': int(count_r), 'count_g': int(count_g), 'count_b': int(count_b),
    }
    _bc_sync_ticks = time.ticks_ms()
    _bc_sync_sec = int(pi_unix_sec)
    print('BC_STATUS_SET')


def _bc_is_word(text):
    """Tem letra fora da _BC_FONT? Então a palavra INTEIRA vai em font6:
    misturar as duas fontes no herói ("ERRO" com o R grosso e E/O finos,
    "SOLAR." com o M grosso) era o defeito mais visível (revisão 15/10)."""
    for ch in text:
        if ch != ' ' and ch not in _BC_FONT:
            return True
    return False


def _bc_measure(text):
    """Advance width of `text` at scale 1 (BC font, ou font6 se for palavra)."""
    if not text:
        return 0
    if _bc_is_word(text):
        try:
            return _g.measure_text(text, 1)
        except Exception:
            return len(text) * _BC_FONT_ADVANCE
    # Ponto de milhar estreito: 5 dígitos + ponto = 32 px, cabe em 2x.
    return len(text) * _BC_FONT_ADVANCE - text.count('.') * (_BC_FONT_ADVANCE - 2)


def _bc_draw_text(text, x, y, scale, color_pen, bold=False):
    """Draw `text` at (x, y) using the custom 5x7 font with fallback to
    the built-in 8x8 for unknown chars. Returns advance width used.

    bold=True renders each set bit as a (scale+1)x(scale+1) block instead
    of scale×scale — thickens strokes in all directions for the big
    numbers."""
    set_pen = _g.set_pen
    set_pen(color_pen)
    if _bc_is_word(text):
        # palavra: font6 inteira (negrito = 2 desenhos, como os rótulos)
        _g.text(text, x, y, -1, scale)
        if bold:
            _g.text(text, x + 1, y, -1, scale)
        return _bc_measure(text) * scale
    pixel = _g.pixel
    rectangle = _g.rectangle
    bw = scale + 1 if bold else scale
    bh = scale + 1 if bold else scale
    cx = x
    adv = _BC_FONT_ADVANCE * scale
    for ch in text:
        glyph = _BC_FONT.get(ch)
        if glyph is not None:
            # Draw 5x7 bitmap pixel-by-pixel, scaled.
            for ry in range(_BC_FONT_H):
                row = glyph[ry]
                if not row:
                    continue
                py = y + ry * scale
                for rx in range(_BC_FONT_W):
                    if row & (1 << (_BC_FONT_W - 1 - rx)):
                        px = cx + rx * scale
                        if scale == 1 and not bold:
                            pixel(px, py)
                        else:
                            rectangle(px, py, bw, bh)
        else:
            # Fallback: built-in 8x8 (cell is 6 wide at scale, matches advance).
            _g.text(ch, cx, y, -1, scale)
            if bold:
                _g.text(ch, cx + 1, y, -1, scale)
        cx += 2 * scale if ch == "." else adv
    return cx - x


def _bc_draw_centered(text, region_y, region_h, scale, color_pen, bold=False):
    """Draw `text` horizontally + vertically centered inside the region
    [region_y, region_y + region_h)."""
    text_w = _bc_measure(text) * scale
    text_h = _BC_FONT_H * scale
    x = max(0, (_W - text_w) // 2)
    y = region_y + max(0, (region_h - text_h) // 2)
    _bc_draw_text(text, x, y, scale, color_pen, bold=bold)


def _bc_fit_scale(text, max_scale):
    """Largest scale in [1..max_scale] so text fits in panel width."""
    if not text:
        return 1
    base = _bc_measure(text)
    for s in range(max_scale, 0, -1):
        if base * s <= _W:
            return s
    return 1


def _render_bc_status_frame(b_pct):
    """Draw one dual_status frame.

    Background: matrix rain at reduced brightness (subtle, behind content).
    Foreground (drawn on top, opaque): MRR + timestamp + count.
    """
    cfg = _bc_status_cfg
    if cfg is None:
        return

    set_pen = _g.set_pen
    create_pen = _g.create_pen

    # ── Background: matrix rain at ~30% brightness ──
    # _render_matrix clears+paints the whole panel; we draw content on top.
    # Re-init each call so the rain is fresh (no stale columns from prior modes).
    matrix_b = (b_pct * 30) // 100
    _render_matrix(matrix_b)

    # Scaled content colors
    mrr_r = (cfg['mrr_r'] * b_pct) // 100
    mrr_g = (cfg['mrr_g'] * b_pct) // 100
    mrr_b = (cfg['mrr_b'] * b_pct) // 100
    cnt_r = (cfg['count_r'] * b_pct) // 100
    cnt_g = (cfg['count_g'] * b_pct) // 100
    cnt_b = (cfg['count_b'] * b_pct) // 100
    # Timestamp — fixed warm-white that contrasts with green matrix bg.
    # Using MRR-tinted accent used to blend into the rain; warm-white pops
    # regardless of the MRR color the user picks.
    ts_bright_r = (235 * b_pct) // 100
    ts_bright_g = (225 * b_pct) // 100
    ts_bright_b = (180 * b_pct) // 100
    ts_dim_r = (110 * b_pct) // 100
    ts_dim_g = (105 * b_pct) // 100
    ts_dim_b = ( 85 * b_pct) // 100

    # ── Top: MRR (rows 0-23 = 24px region, scale 3, BOLD) ──
    mrr = cfg['mrr']
    mrr_scale = _bc_fit_scale(mrr, max_scale=3) if mrr else 1
    mrr_pen = create_pen(mrr_r, mrr_g, mrr_b)
    if mrr:
        _bc_draw_centered(mrr, 0, 24, mrr_scale, mrr_pen, bold=True)

    # ── Middle: timestamp (date NO flash, time FLASHES) ──
    elapsed_ms = time.ticks_diff(time.ticks_ms(), _bc_sync_ticks)
    if elapsed_ms < 0:
        elapsed_ms = 0
    cur_sec = _bc_sync_sec + elapsed_ms // 1000
    sub_sec_ms = elapsed_ms % 1000
    # Pi sends a local-shifted epoch (calendar.timegm(localtime())) so that
    # the Pico — which has no TZ database and interprets epochs as UTC —
    # displays the Pi's local wall-clock. gmtime/localtime are equivalent
    # on RP2040; gmtime is the explicit choice.
    lt = time.gmtime(cur_sec)
    year, month, mday = lt[0], lt[1], lt[2]
    hour, minute, second = lt[3], lt[4], lt[5]
    date_str = _fmt2(mday) + '/' + _fmt2(month) + '/' + _fmt4(year)
    time_str = _fmt2(hour) + ':' + _fmt2(minute) + ':' + _fmt2(second)

    # Date — constant dim warm-white (no flash), centered in rows 24-31
    date_pen = create_pen(ts_dim_r, ts_dim_g, ts_dim_b)
    _bc_draw_centered(date_str, 24, 8, 1, date_pen)

    # Time — flashes: bright warm-white for first ~180ms of each second, dim after
    flash = sub_sec_ms < 180
    if flash:
        time_pen = create_pen(ts_bright_r, ts_bright_g, ts_bright_b)
    else:
        time_pen = create_pen(ts_dim_r, ts_dim_g, ts_dim_b)
    _bc_draw_centered(time_str, 32, 8, 1, time_pen)

    # ── Bottom: customer count (rows 40-63 = 24px region, BOLD, count_color) ──
    count = cfg['count']
    count_scale = _bc_fit_scale(count, max_scale=3) if count else 1
    count_pen = create_pen(cnt_r, cnt_g, cnt_b)
    if count:
        _bc_draw_centered(count, 40, 24, count_scale, count_pen, bold=True)


def run_dual_status(start_frame, count, brightness):
    """Render `count` frames of dual_status. Reads Pico's own clock
    each frame — no per-frame USB traffic from the Pi."""
    b_pct = max(0, min(100, int(brightness)))
    t0 = time.ticks_ms()
    for fi in range(count):
        _render_bc_status_frame(b_pct)
        _c.update()
    ms = time.ticks_diff(time.ticks_ms(), t0)
    print('TEXTFX_MS', ms, 'COUNT', count)
    return ms


# ── Announcement + Alarm (wrapper STAGE-CURATOR, spec §4.2/§4.3) ────────
#
# O cartão universal de evento (3 atos num único modo) e o alarme crítico
# (strobe + latch). Timing 100% por ticks_diff desde o setter — NUNCA por
# frame count (o pump real varia 10-125fps com jitter). Punch = envelope
# interno de PEN (_env), porque o brightness do pump clampa em 100.

try:
    import json as _json
except ImportError:
    import ujson as _json


def _dim_pen(b_pct):
    """create_pen com brilho aplicado (0-100). digest/alarm ignoravam b_pct:
    o modo noturno (35/45) nunca escurecia o repouso nem o alarme."""
    if b_pct >= 100:
        return _g.create_pen
    cp = _g.create_pen
    return lambda r, g, b: cp(r * b_pct // 100, g * b_pct // 100, b * b_pct // 100)


def _text_scale(text, max_w=62):
    """Escala 2 se o texto CABE (font6 é proporcional — len*6 subestimava:
    "SERVER" cabe a s2 mas caía para s1). Fallback p/ firmware sem measure."""
    try:
        w2 = _g.measure_text(text, 2)
    except Exception:
        w2 = len(text) * 12
    if w2 <= max_w:
        return 2, w2
    try:
        return 1, _g.measure_text(text, 1)
    except Exception:
        return 1, len(text) * 6


def _marquee(text, y, t, x0=2, gap=12):
    """Letreiro a 20 px/s que começa JÁ legível em x0 (antes entrava pela
    borda direita: ~3 s de painel vazio); laço contínuo, cópia após `gap`."""
    period = len(text) * 6 + gap
    x = x0 - (t * 20 // 1000) % period
    while x < _W:
        _g.text(text, x, y, -1, 1)
        x += period


def _alarm_l2(line2, t):
    """(texto, estático?) da linha 2 do alarme. 'A|B' = páginas que alternam a
    cada 2500 ms, cada uma estática; ≤10 chars estático; senão letreiro."""
    if '|' in line2:
        pages = [p_.strip() for p_ in line2.split('|') if p_.strip()]
        if not pages:
            return '', True
        return pages[(t // 2500) % len(pages)], True
    return line2, len(line2) <= 10


def _center_x(text):
    """x para centrar font6 (proporcional) pela largura real."""
    return max(0, (_W - _g.measure_text(text, 1)) // 2)


def _env(f_num, f_den, r, g, b):
    """Envelope de punch: multiplica RGB com cap 255/canal (spec §4.2)."""
    rr = r * f_num // f_den
    gg = g * f_num // f_den
    bb = b * f_num // f_den
    if rr > 255: rr = 255
    if gg > 255: gg = 255
    if bb > 255: bb = 255
    return rr, gg, bb


_anno_cfg = None
_anno_sync_ticks = 0

_HERALD_MS = 1800
_RELEASE_MS = 1000
_ODO_FREEZE_FLASH_MS = 180


def set_announcement_json(cfg_json):
    """Pi calls once with the full announcement config as JSON (spec §4.2)."""
    global _anno_cfg, _anno_sync_ticks
    _anno_cfg = _json.loads(cfg_json)
    _anno_sync_ticks = time.ticks_ms()
    print('ANNOUNCE_SET')


def _anno_total_ms():
    cfg = _anno_cfg
    if cfg is None:
        return 0
    hold = cfg.get('hold_ms', 5000)
    return _HERALD_MS + hold + _RELEASE_MS


# ── Aberturas do PAGAMENTO (v3.6) ───────────────────────────────────────
#
# 4 estilos aprovados em 16/10: 'jackpot' (padrão), 'bag', 'dollar', 'coins'.
# Port 1:1 de frontend/src/mirror/heralds.ts — só inteiros (o MicroPython tem
# float de 32 bits), tudo por tempo (0.._HERALD_MS), sprites como texto.

_SPRITES = {
    'bag': (
        '.....oooooooooooo.....',
        '......obbbbbbbbo......',
        '.......obbbbbbo.......',
        '......tobbbbbbot......',
        '.......tttttttt.......',
        '......tobbbbbbot......',
        '........obbbbo........',
        '......oobbbbbboo......',
        '....oobbbbbbbbbdoo....',
        '...ollbbbbbbbbbdddo...',
        '..olllbbbb$bbbbddddo..',
        '..olllbb$$$$$bbddddo..',
        '.ollllb$$b$bbbbbddddo.',
        '.ollllb$$b$bbbbbddddo.',
        '.ollllbb$$$$bbbbddddo.',
        '.obbbbbbbb$b$$bbddddo.',
        '.obbbbbbbb$b$$bbddddo.',
        '.obbbbb$$$$$bbbbddddo.',
        '..obbbbbbb$bbbbddddo..',
        '..obbbbbbbbbbbbddddo..',
        '...obbbbbbbbbbbdddo...',
        '....obbbbbbbbbbddo....',
        '.....oobbbbbbbboo.....',
        '.......oooooooo.......',
    ),
    'coin': (
        '..ooo..',
        '.oyyyo.',
        'oyllyyo',
        'oylyyyo',
        'oyyyydo',
        '.oyydo.',
        '..ooo..',
    ),
    'big_dollar': (
        '....##....',
        '..######..',
        '.########.',
        '###.##..##',
        '###.##....',
        '.######...',
        '..#######.',
        '....######',
        '....##.###',
        '##..##.###',
        '.########.',
        '..######..',
        '....##....',
        '....##....',
    ),
    'seven': (
        '#########',
        '#########',
        '......###',
        '.....###.',
        '....###..',
        '...###...',
        '...###...',
        '..###....',
        '..###....',
        '..###....',
    ),
    'diamond': (
        '....#....',
        '...###...',
        '..#####..',
        '.#######.',
        '#########',
        '.#######.',
        '..#####..',
        '...###...',
        '....#....',
    ),
}

_H_GOLD = (255, 190, 40)
_H_GOLD_D = (170, 110, 20)
_H_GOLD_L = (255, 240, 170)
_H_GREEN = (0, 255, 70)
_H_WHITE = (255, 255, 235)
_H_BLUE = (60, 170, 255)
_BAG_PAL = {'o': (120, 75, 25), 'b': (205, 145, 60), 'l': (245, 200, 120),
            'd': (150, 100, 40), 't': (255, 215, 90), '$': _H_GREEN}
_BAG_PAL_FLASH = dict(_BAG_PAL)
_BAG_PAL_FLASH['$'] = _H_WHITE
_COIN_PAL = {'o': _H_GOLD_D, 'y': _H_GOLD, 'l': _H_GOLD_L, 'd': (200, 140, 25)}
_COIN_PAL_SPIN = {'o': _H_GOLD_D, 'y': _H_GOLD, 'l': _H_WHITE, 'd': (200, 140, 25)}


_H_PENS = {}     # (r,g,b) → pen: create_pen por pixel custava ~0,2 ms no RP2350
_H_RUNS = {}     # (id(rows), id(pal), s) → faixas horizontais pré-calculadas


def _h_pen(c):
    p = _H_PENS.get(c)
    if p is None:
        p = _g.create_pen(c[0], c[1], c[2])
        _H_PENS[c] = p
    return p


def _h_runs(rows, pal, s):
    """Sprite → [(dx, dy, w, h, cor)] juntando pixels vizinhos da mesma cor.
    Mesmo resultado na tela que pintar pixel a pixel (o espelho faz assim),
    com ~5× menos chamadas de rectangle()."""
    key = (id(rows), id(pal), s)
    runs = _H_RUNS.get(key)
    if runs is not None:
        return runs
    runs = []
    for j in range(len(rows)):
        row = rows[j]
        i = 0
        n = len(row)
        while i < n:
            c = pal.get(row[i])
            if c is None:
                i += 1
                continue
            k = i + 1
            while k < n and pal.get(row[k]) == c:
                k += 1
            runs.append((i * s, j * s, (k - i) * s, s, c))
            i = k
    _H_RUNS[key] = runs
    return runs


def _h_sprite(rows, pal, x, y, s, over=None, ymin=-999, ymax=999):
    """Sprite com escala inteira. Sem `over`: faixas pré-calculadas (rápido).
    Com `over(code, px, py)` (brilho por pixel): caminho pixel a pixel."""
    set_pen = _g.set_pen
    rect = _g.rectangle
    if over is None:
        for dx, dy, w, h, c in _h_runs(rows, pal, s):
            yy = y + dy
            if yy + h <= ymin or yy >= ymax:
                continue  # fora da janela do rolo
            set_pen(_h_pen(c))
            rect(x + dx, yy, w, h)
        return
    for j in range(len(rows)):
        row = rows[j]
        for i in range(len(row)):
            code = row[i]
            base = pal.get(code)
            if base is None:
                continue
            c = over(code, x + i * s, y + j * s) or base
            set_pen(_h_pen(c))
            rect(x + i * s, y + j * s, s, s)


def _h_ring(cx, cy, r):
    """Contorno de círculo (ponto médio, inteiros) — igual ao espelho."""
    pixel = _g.pixel
    x, y, err = r, 0, 1 - r
    while x >= y:
        for a, b in ((x, y), (y, x), (-y, x), (-x, y), (-x, -y), (-y, -x), (y, -x), (x, -y)):
            pixel(cx + a, cy + b)
        y += 1
        if err < 0:
            err += 2 * y + 1
        else:
            x -= 1
            err += 2 * (y - x) + 1


def _h_tri(t, period):  # 0..100..0
    p = t % period
    h = period // 2
    return (p * 100) // h if p < h else ((period - p) * 100) // h


def _h_star(x, y, k, c):
    if k <= 0:
        return
    _g.set_pen(_g.create_pen(c[0] * k // 100, c[1] * k // 100, c[2] * k // 100))
    pixel = _g.pixel
    pixel(x, y); pixel(x - 1, y); pixel(x + 1, y); pixel(x, y - 1); pixel(x, y + 1)
    if k > 60:
        _g.set_pen(_g.create_pen(_H_WHITE[0], _H_WHITE[1], _H_WHITE[2]))
        pixel(x, y)


def _h_bag(t):
    rows = _SPRITES['bag']
    s = 2
    w, h = len(rows[0]) * s, len(rows) * s
    x = (64 - w) >> 1
    y_end = 64 - h - 2
    if t < 420:
        y = -h + ((y_end + h) * t * t) // (420 * 420)
    elif t < 640:
        y = y_end - (10 * _h_tri(t - 420, 440)) // 100
    elif t < 800:
        y = y_end - (4 * _h_tri(t - 640, 320)) // 100
    else:
        y = y_end
    _h_sprite(rows, _BAG_PAL_FLASH if 880 <= t < 1040 else _BAG_PAL, x, y, s)
    if t >= 800:
        pts = ((6, 12), (57, 10), (4, 40), (59, 36), (10, 58), (54, 57))
        for i in range(len(pts)):
            _h_star(pts[i][0], pts[i][1], _h_tri(t - 800 + i * 170, 520), _H_GOLD_L)


_H_DOLLAR_PAL = {'#': _H_GREEN}
_H_DOLLAR_PULSE = {'#': (140, 255, 170)}


def _h_dollar(t):
    rows = _SPRITES['big_dollar']
    sw, sh = len(rows[0]), len(rows)
    s = 1 if t < 160 else 2 if t < 300 else 4 if t < 440 else 3
    x, y = (64 - sw * s) >> 1, (64 - sh * s) >> 1
    for t0 in (300, 650):
        if t >= t0:
            r = 6 + ((t - t0) * 6) // 100
            if r < 46:
                k = 100 - r * 2
                _g.set_pen(_g.create_pen(_H_GREEN[0] * k // 100, _H_GREEN[1] * k // 100, _H_GREEN[2] * k // 100))
                _h_ring(32, 32, r)
    band = -24 + ((t - 700) * 110) // 650 if 700 <= t < 1350 else -999
    pulse = t >= 1350 and ((t - 1350) // 150) % 2 == 0

    def over(code, px, py):
        d = px + py - band - 32
        if 0 <= d < 7:
            return _H_WHITE
        return (140, 255, 170) if pulse else None
    if band == -999:
        _h_sprite(rows, _H_DOLLAR_PULSE if pulse else _H_DOLLAR_PAL, x, y, s)
    else:
        _h_sprite(rows, _H_DOLLAR_PAL, x, y, s, over)


def _h_land_dt(layer):
    y_land = 57 - layer * 6
    dt = 0
    while -7 + (dt * dt * 64) // 250000 < y_land:
        dt += 1
    return dt


_H_LAND_DT = None


def _h_coins(t):
    global _H_LAND_DT
    if _H_LAND_DT is None:
        _H_LAND_DT = [_h_land_dt(l) for l in range(3)]
    rows = _SPRITES['coin']
    for layer in range(3):
        for i in range(8):
            x = 1 + i * 8 + (layer % 2) * 3
            ts = layer * 330 + ((i * 137 + layer * 59) % 260)
            if t < ts:
                continue
            dt = t - ts
            y_land = 57 - layer * 6
            y = -7 + (dt * dt * 64) // 250000
            if y >= y_land:
                after = dt - _H_LAND_DT[layer]
                y = y_land - (4 * _h_tri(after, 280)) // 100 if after < 140 else y_land
            spin = y == y_land and ((t // 120) + i + layer) % 4 == 0
            _h_sprite(rows, _COIN_PAL_SPIN if spin else _COIN_PAL, x, y, 1)


_REEL = ('big_dollar', 'seven', 'diamond')
_REEL_PAL = {'big_dollar': {'#': _H_GREEN}, 'seven': {'#': _H_GOLD}, 'diamond': {'#': _H_BLUE}}
_REEL_WHITE = {'#': _H_WHITE}
_H_BULBS = None


def _h_jackpot(t):
    global _H_BULBS
    cell, top, ww, wh = 20, 20, 18, 22
    wins = (3, 23, 43)
    stops = (700, 1050, 1400)
    set_pen = _g.set_pen
    cp = _g.create_pen
    rect = _g.rectangle
    if _H_BULBS is None:
        b = [(x, 1) for x in range(1, 63, 4)]
        b += [(62, y) for y in range(5, 63, 4)]
        b += [(x, 62) for x in range(61, 0, -4)]
        b += [(1, y) for y in range(58, 2, -4)]
        _H_BULBS = b
    all_on = t >= 1400 and ((t - 1400) // 100) % 2 == 0
    on_pen, off_pen = _h_pen(_H_GOLD), _h_pen((60, 40, 10))
    phase = t // 70
    for i in range(len(_H_BULBS)):
        bx, by = _H_BULBS[i]
        on = all_on if t >= 1400 else (i + phase) % 3 == 0
        set_pen(on_pen if on else off_pen)
        rect(bx, by, 2, 2)
    set_pen(cp(_H_GOLD_D[0], _H_GOLD_D[1], _H_GOLD_D[2]))
    for wx in wins:
        rect(wx - 1, top - 1, ww + 2, 1); rect(wx - 1, top + wh, ww + 2, 1)
        rect(wx - 1, top - 1, 1, wh + 2); rect(wx + ww, top - 1, 1, wh + 2)
    for ri in range(3):
        wx, stop = wins[ri], stops[ri]
        land_at = cell * 3 * (6 + ri)
        if t < stop:
            off = ((t * (8 + ri * 2)) // 10 + ri * 23) % (cell * 3)
        elif t < stop + 140:
            off = land_at - (6 * _h_tri(t - stop, 280)) // 100
        else:
            off = land_at
        _g.set_clip(wx, top, ww, wh)
        done = t >= stop + 140
        for k in range(-1, 3):
            idx = ((off // cell) + k) % 3
            name = _REEL[idx]
            rows = _SPRITES[name]
            sy = top + k * cell - (off % cell) + ((wh - len(rows)) >> 1)
            sx = wx + ((ww - len(rows[0])) >> 1)
            pal = _REEL_WHITE if (done and name == 'big_dollar' and all_on) else _REEL_PAL[name]
            _h_sprite(rows, pal, sx, sy, 1, None, top, top + wh)
        _g.remove_clip()
    if t >= 1400:
        c = _H_WHITE if all_on else _H_GOLD
        set_pen(cp(c[0], c[1], c[2]))
        _g.text('PAGO!', 18, 8, -1, 1)


def _draw_herald(style, t):
    if style == 'jackpot':
        _h_jackpot(t)
    elif style == 'bag':
        _h_bag(t)
    elif style == 'dollar':
        _h_dollar(t)
    elif style == 'coins':
        _h_coins(t)
    else:
        return False
    return True


def _render_announcement_frame(b_pct):
    """One frame of the 3-act announcement, indexed by elapsed_ms only."""
    cfg = _anno_cfg
    if cfg is None:
        return

    set_pen = _g.set_pen
    create_pen = _g.create_pen
    draw_text = _g.text
    pixel = _g.pixel

    elapsed = time.ticks_diff(time.ticks_ms(), _anno_sync_ticks)
    if elapsed < 0:
        elapsed = 0
    total = _anno_total_ms()
    if elapsed >= total:
        elapsed = total - 1  # clamp: fica no último pixel do release

    r, g, b = cfg.get('r', 0), cfg.get('g', 255), cfg.get('b', 70)
    strobe = cfg.get('strobe', 1)
    hold = cfg.get('hold_ms', 5000)
    feature_end = _HERALD_MS + hold

    # ── fundo ── (v3.1: camada animada opcional, ex. brilho verde no pagamento)
    set_pen(create_pen(0, 0, 0))
    _g.clear()
    _draw_bg(cfg.get('bg'), elapsed, create_pen)

    # RELEASE (últimos 1000ms): conteúdo sobe 25px/s, envelope ×1.6→×1.0
    rise = 0
    f_num, f_den = 16, 10
    if elapsed > feature_end:
        rel = elapsed - feature_end
        rise = (rel * 25) // 1000
        f_num = 16 - (6 * rel // _RELEASE_MS)  # 1.6 → 1.0

    if elapsed < _HERALD_MS:
        # abertura especial do pagamento (jackpot/bag/dollar/coins)
        if cfg.get('herald') and _draw_herald(cfg['herald'], elapsed):
            return
        # ── ATO 1: HERALD (0-1800ms) ──
        # Borda 2px accent acesa em [0,250)∪[500,750) quando strobe
        if strobe and (elapsed < 250 or (500 <= elapsed < 750)):
            br, bg_, bb = _env(23, 10, r, g, b)
            set_pen(create_pen(br, bg_, bb))
            for x in range(_W):
                pixel(x, 0); pixel(x, 1)
                pixel(x, _H - 2); pixel(x, _H - 1)
            for y in range(_H):
                pixel(0, y); pixel(1, y)
                pixel(_W - 2, y); pixel(_W - 1, y)
        # Glyph zoom: escala em degraus 1→máximo que cabe nos primeiros 600ms
        glyph = cfg.get('glyph', '')
        if glyph:
            prog = elapsed
            if prog > 600:
                prog = 600
            max_s = 8
            while max_s > 1 and _bc_measure(glyph) * max_s > _W - 8:
                max_s -= 1
            grow = 1 + (max_s - 1) * prog // 600
            br, bg_, bb = _env(23, 10, r, g, b)
            set_pen(create_pen(br, bg_, bb))
            _bc_draw_centered(glyph, 0, _H, grow, create_pen(br, bg_, bb))
        return

    # ── ATO 2: FEATURE (1800ms - feature_end) ──
    # Glyph encolhe p/ tag de canto (rows 0-9, s1) + kicker ao lado
    tag = cfg.get('tag', '')
    glyph = cfg.get('glyph', '')
    ar, ag, ab = _env(f_num, f_den, r // 2, g // 2, b // 2)
    accent = create_pen(ar, ag, ab)
    tx = 2
    if glyph:
        set_pen(accent)
        _bc_draw_text(glyph[:3], tx, 1, 1, accent)
        tx += _bc_measure(glyph[:3]) + 3
    if tag:
        # kicker em negrito: em font6 fina M/N pareciam minúsculas ("pAGO")
        _bold_text(tag[:10], tx, 2, accent)
    for dx in range(_W):
        pixel(dx, 11)

    # Hero BC bold centrado rows 12-40 (com odometer)
    hero = cfg.get('hero', '')
    steps = cfg.get('steps') or []
    if steps:
        acc = _HERALD_MS
        shown = steps[-1]
        for i, s in enumerate(steps):
            sms = cfg.get('steps_ms') or []
            acc += sms[i] if i < len(sms) else 300
            if elapsed < acc:
                shown = s
                break
        # flash branco ao congelar no último step
        last_acc = _HERALD_MS
        sms = cfg.get('steps_ms') or []
        for i in range(len(steps)):
            last_acc += sms[i] if i < len(sms) else 300
        if shown is steps[-1] and elapsed > last_acc and \
                elapsed - last_acc < _ODO_FREEZE_FLASH_MS:
            hero_pen = create_pen(255, 255, 255)
        else:
            hr, hg, hb = _env(f_num, f_den, r, g, b)
            hero_pen = create_pen(hr, hg, hb)
        hero = shown
    else:
        hr, hg, hb = _env(f_num, f_den, r, g, b)
        hero_pen = create_pen(hr, hg, hb)
    hero = str(hero)[:10]
    hs = _bc_fit_scale(hero, 3)
    hy = 12 - rise
    _bc_draw_centered(hero, hy, 28, hs, hero_pen, bold=True)

    # Context rows 44-51 accent 70% — estático ≤10, marquee >10 (20px/s após 600ms)
    context = str(cfg.get('context', ''))[:24]
    if context:
        cr, cg, cb = _env(f_num, f_den, r * 7 // 10, g * 7 // 10, b * 7 // 10)
        set_pen(create_pen(cr, cg, cb))
        if len(context) <= 10:
            draw_text(context, max(0, (_W - len(context) * 6) // 2), 44 - rise, -1, 1)
        else:
            _marquee(context, 44 - rise, elapsed - _HERALD_MS)

    # Bar rows 56-61 sobre trilho 15%
    bp = cfg.get('bar_pct', -1)
    if bp is not None and bp >= 0:
        trail = (15 * b_pct) // 100
        set_pen(create_pen(trail, trail, trail))
        for by in range(56, 62):
            for bx in range(4, _W - 4):
                pixel(bx, by)
        fw = ((_W - 8) * max(0, min(100, int(bp)))) // 100
        if fw > 0:
            br, bg_, bb = _env(f_num, f_den, r, g, b)
            set_pen(create_pen(br, bg_, bb))
            for by in range(56, 62):
                for bx in range(4, 4 + fw):
                    pixel(bx, by)


def run_announcement(start_frame, count, brightness):
    """Pump do announcement — render por elapsed_ms, nunca por frame."""
    b_pct = max(0, min(100, int(brightness)))
    t0 = time.ticks_ms()
    for fi in range(count):
        _render_announcement_frame(b_pct)
        _c.update()
    ms = time.ticks_diff(time.ticks_ms(), t0)
    print('TEXTFX_MS', ms, 'COUNT', count)
    return ms


# ── Alarm (alert:critical — strobe + latch, spec §4.3) ──────────────────

_alarm_cfg = None
_alarm_sync_ticks = 0


def set_alarm(line1, line2, strobe_ms, latch_ms, pi_unix_sec):
    global _alarm_cfg, _alarm_sync_ticks
    _alarm_cfg = {
        'line1': line1 or '',
        'line2': line2 or '',
        'strobe_ms': max(0, int(strobe_ms)),
        'latch_ms': max(0, int(latch_ms)),
    }
    _alarm_sync_ticks = time.ticks_ms()
    print('ALARM_SET')


def _render_alarm_frame(b_pct):
    """Fase 1 STROBE (alterna 250ms full-red/preto) + Fase 2 LATCH."""
    cfg = _alarm_cfg
    if cfg is None:
        return

    set_pen = _g.set_pen
    create_pen = _dim_pen(b_pct)
    draw_text = _g.text
    pixel = _g.pixel

    elapsed = time.ticks_diff(time.ticks_ms(), _alarm_sync_ticks)
    if elapsed < 0:
        elapsed = 0

    strobe_ms = cfg['strobe_ms']
    line1 = cfg['line1'][:10]

    if elapsed < strobe_ms:
        # ── FASE 1: STROBE — máximo de atenção que o hardware sabe dar ──
        phase = (elapsed // 250) % 2
        if phase == 0:
            # (A) painel VERMELHO cheio + headline em PRETO
            set_pen(create_pen(200, 0, 0))
            _g.clear()
            if line1:
                # (v2 passava a cor como 4º argumento — que é o wordwrap: o
                # texto saía VERMELHO sobre vermelho, invisível na fase A)
                scale, w = _text_scale(line1)
                set_pen(create_pen(0, 0, 0))
                draw_text(line1, max(0, (_W - w) // 2), 28, -1, scale)
        else:
            # (B) preto + headline vermelho + borda 2px vermelha
            set_pen(create_pen(0, 0, 0))
            _g.clear()
            if line1:
                scale, w = _text_scale(line1)
                set_pen(create_pen(255, 30, 30))
                draw_text(line1, max(0, (_W - w) // 2), 28, -1, scale)
            # detalhe curto (ou a página corrente) já no strobe, estático
            txt, static = _alarm_l2(cfg['line2'][:48], elapsed)
            if txt and static:
                set_pen(create_pen(255, 150, 30))
                draw_text(txt, _center_x(txt), 44, -1, 1)
            set_pen(create_pen(255, 30, 30))
            for x in range(_W):
                pixel(x, 0); pixel(x, 1)
                pixel(x, _H - 2); pixel(x, _H - 1)
            for y in range(_H):
                pixel(0, y); pixel(1, y)
                pixel(_W - 2, y); pixel(_W - 1, y)
        return

    # ── FASE 2: LATCH — fundo (12,0,0), headline branco, detail marquee ──
    set_pen(create_pen(12, 0, 0))
    _g.clear()
    latch_elapsed = elapsed - strobe_ms
    if line1:
        scale, w = _text_scale(line1, 61)
        set_pen(create_pen(255, 255, 255))
        draw_text(line1, max(0, (_W - w - 1) // 2), 20, -1, scale)
        if scale == 2:  # bold = duplo draw 1px offset
            draw_text(line1, max(0, (_W - w - 1) // 2) + 1, 20, -1, scale)
    # sistema · headline · detalhe: páginas 'A|B', estático ≤10, ou letreiro
    txt, static = _alarm_l2(cfg['line2'][:48], latch_elapsed)
    if txt:
        set_pen(create_pen(255, 150, 30))
        if static:
            draw_text(txt, _center_x(txt), 44, -1, 1)
        else:
            _marquee(txt, 44, latch_elapsed)
    # Borda 1px vermelha piscando 1Hz (150ms on, envelope ×1.6)
    if (latch_elapsed % 1000) < 150:
        br, bg_, bb = _env(16 * max(1, b_pct) // 100, 10, 255, 40, 40)
        set_pen(create_pen(br, bg_, bb))
        for x in range(_W):
            pixel(x, 0); pixel(x, _H - 1)
        for y in range(_H):
            pixel(0, y); pixel(_W - 1, y)


def run_alarm(start_frame, count, brightness):
    b_pct = max(0, min(100, int(brightness)))
    t0 = time.ticks_ms()
    for fi in range(count):
        _render_alarm_frame(b_pct)
        _c.update()
    ms = time.ticks_diff(time.ticks_ms(), t0)
    print('TEXTFX_MS', ms, 'COUNT', count)
    return ms


# ── Digest — o resting state que vale a olhada (spec §4.4) ──────────────
#
# Estado de repouso do wrapper: slots rotacionando a cada 6s (por ticks),
# slot-relógio fixo com HH:MM BC bold + linha de progresso do minuto, badge,
# ticker no rodapé e pixel de vida. soft=1 troca conteúdo sem resetar dwell.

_digest_cfg = None
_digest_sync_ticks = 0
_digest_sync_sec = 0
_DIGEST_SLOT_MS = 6000
_DIGEST_SLIDE_MS = 400   # legado (v2); v3 usa cfg['trans_ms']
_DIGEST_TRANS_MS = 600


def set_digest_json(cfg_json, soft=0):
    """Pi empurra o cfg do digest. soft=1 preserva o dwell da rotação."""
    global _digest_cfg, _digest_sync_ticks, _digest_sync_sec
    new = _json.loads(cfg_json)
    if soft and _digest_cfg is not None:
        _digest_sync_ticks, _digest_sync_sec = _digest_cfg['_sync_ticks'], _digest_cfg['_sync_sec']
    else:
        _digest_sync_ticks = time.ticks_ms()
        _digest_sync_sec = int(new.get('pi_unix_sec', 0))
        new['_sync_ticks'] = _digest_sync_ticks
        new['_sync_sec'] = _digest_sync_sec
        _digest_cfg = new
        print('DIGEST_SET')
        return
    new['_sync_ticks'] = _digest_sync_ticks
    new['_sync_sec'] = _digest_sync_sec
    _digest_cfg = new
    print('DIGEST_SOFT')


# ── Camadas de fundo (v3.1) ─────────────────────────────────────────────
#
# Fundo animado ATRÁS da informação (matrix, estrelas, brilho, ondas,
# chuva). Regras para caber no RP2350 a 60 fps junto com o conteúdo:
#   - indexado por TEMPO (t_ms), nunca por quadro → mesma velocidade a
#     qualquer fps e o espelho web desenha idêntico;
#   - poucos pixels/chamadas por quadro (matrix ≈ 60 text(), estrelas ≈ 30
#     pixel(), ondas = 32 rectangle()); pen pré-calculado por nível;
#   - aleatoriedade por hash determinístico (_h32), sem random.

def _h32(a):
    a = (a * 2654435761) & 0xFFFFFFFF
    a ^= a >> 15
    a = (a * 2246822519) & 0xFFFFFFFF
    a ^= a >> 13
    return a & 0xFFFFFFFF


_BG_CACHE = {}


def _bg_params(mode):
    """Constantes por elemento, calculadas UMA vez (o _h32 de 32 bits vira
    inteiro grande no MicroPython e alocava a cada chamada: +11 ms/quadro)."""
    c = _BG_CACHE.get(mode)
    if c is not None:
        return c
    if mode == 'matrix':
        c = []
        for i in range(_W // 6):
            h = _h32(i * 7919 + 13)
            trail = 4 + (h >> 4) % 7
            period = _H + 12 + trail * 6
            c.append((14 + (h & 15), trail, period, (h >> 8) % period))
    elif mode == 'stars':
        c = []
        for i in range(30):
            h = _h32(i * 104729 + 7)
            c.append((1 + i % 3, (h >> 6) % _H, h % 640 * 10))
    elif mode == 'sparkle':
        c = [(_h32(i * 9973) % 4096, _h32(i * 7741 + 5) % 4096) for i in range(28)]
    elif mode == 'rain':
        c = []
        for i in range(22):
            h = _h32(i * 6151 + 3)
            c.append((40 + (h & 31), (h >> 5) % _W, (h >> 11) % (_H + 8),
                      2 + (h >> 20) % 3, 55 + (h >> 22) % 45))
    else:
        c = ()
    _BG_CACHE[mode] = c
    return c


def _draw_bg(bg, t_ms, cp):
    """bg = {mode, r, g, b, dim(0-100), speed(%)}; cp = create_pen com brilho."""
    if not bg:
        return
    mode = bg.get('mode', 'none')
    if mode == 'none':
        return
    dim = max(0, min(100, int(bg.get('dim', 35))))
    r, g, b = bg.get('r', 0), bg.get('g', 255), bg.get('b', 70)
    spd = max(10, min(400, int(bg.get('speed', 100))))
    t = (t_ms * spd) // 100
    set_pen = _g.set_pen
    pixel = _g.pixel
    rect = _g.rectangle
    prm = _bg_params(mode)

    def lvl(k):  # k 0-100 dentro do dim
        f = dim * k // 100
        return cp(r * f // 100, g * f // 100, b * f // 100)

    if mode == 'matrix':
        # 10 colunas de 6 px; cabeça desce 14–29 px/s, trilho 4–10; os 3
        # primeiros são caracteres (trocam a cada 140 ms), o resto traços
        rl = len(_RAIN_CHARS)
        head_pen = cp(min(255, (r // 3 + 170) * dim // 100),
                      min(255, (g // 3 + 170) * dim // 100),
                      min(255, (b // 3 + 170) * dim // 100))
        pens = [lvl(100 - q * 12) for q in range(8)]
        bucket = t // 140
        for i in range(len(prm)):
            v, trail, period, off = prm[i]
            head = ((t * v) // 1000 + off) % period
            for k in range(trail):
                cy = head - k * 6 - 6
                if cy < -6 or cy >= _H:
                    continue
                set_pen(head_pen if k == 0 else pens[min(7, (k * 8) // trail)])
                if k < 3:
                    ch = _RAIN_CHARS[(i * 7 + k * 13 + (bucket + k) * 29 + (bucket >> 3)) % rl]
                    _g.text(ch, i * 6 + 1, cy, -1, 1)
                else:
                    rect(i * 6 + 2 + (k & 1), cy + 1, 1, 4)
    elif mode == 'stars':
        pens = [lvl(30 + p_ * 23) for p_ in (1, 2, 3)]
        for plane, y, x0 in prm:
            set_pen(pens[plane - 1])
            pixel((x0 - t * plane * 2) // 100 % _W, y)
    elif mode == 'sparkle':
        # 28 brilhos acendendo/apagando (triângulo de 1,2 s); posição muda a
        # cada ciclo (mistura barata de inteiros pequenos)
        for i in range(len(prm)):
            ax, ay = prm[i]
            tt = t + i * 431
            ph = tt % 1200
            k = ph // 6
            k = k if k <= 100 else 200 - k
            if k < 8:
                continue
            cyc = tt // 1200
            set_pen(lvl(k))
            pixel((ax + cyc * 37) % _W, (ay + cyc * 23) % _H)
    elif mode == 'waves':
        # faixas horizontais respirando (32 rectangle por quadro)
        import math
        for y in range(0, _H, 2):
            k = int(50 + 50 * math.sin(y * 0.19 + t * 0.0024))
            set_pen(lvl(k * 6 // 10))
            rect(0, y, _W, 2)
    elif mode == 'rain':
        for v, x0, off, ln, k in prm:
            y = ((t * v) // 1000 + off) % (_H + 8) - 4
            set_pen(lvl(k))
            for j in range(ln):
                pixel((x0 + (y + j) // 8) % _W, y + j)


def _ease(t1000):
    """ease-out cúbico em inteiros: 0..1000 → 0..1000."""
    inv = 1000 - max(0, min(1000, t1000))
    return 1000 - inv * inv * inv // 1000000


def _txt_outline(text, x, y, scale, pen, plate_pen):
    """font6 sobre "placa" preta justa (legível sobre fundo animado).
    Era contorno de 4 desenhos extras: +25 ms/quadro medidos no RP2350;
    a placa é 1 retângulo."""
    if plate_pen is not None:
        try:
            w = _g.measure_text(text, scale)
        except Exception:
            w = len(text) * 6 * scale
        _g.set_pen(plate_pen)
        _g.rectangle(x - 2, y - 2, w + 4, 6 * scale + 3)
    _g.set_pen(pen)
    _g.text(text, x, y, -1, scale)


def _bc_outline(text, x, y, scale, pen, plate_pen):
    if plate_pen is not None:
        w = _bc_measure(text) * scale
        _g.set_pen(plate_pen)
        _g.rectangle(x - 2, y - 2, w + 4, _BC_FONT_H * scale + 4)
    _bc_draw_text(text, x, y, scale, pen, bold=True)


# Ícones 6×6 do rótulo (v3.2) — linhas como bitmask, bit mais alto = esquerda.
_ICONS = {
    'money':  (5, (0b01110, 0b10100, 0b01110, 0b00101, 0b01110, 0b00100)),
    'chart':  (6, (0b000001, 0b000101, 0b000101, 0b010101, 0b010101, 0b111111)),
    'users':  (6, (0b001100, 0b001100, 0b000000, 0b011110, 0b111111, 0b111111)),
    'alert':  (6, (0b001100, 0b001100, 0b001100, 0b001100, 0b000000, 0b001100)),
    'clock':  (5, (0b01110, 0b10101, 0b10111, 0b10001, 0b01110, 0b00000)),
    'star':   (5, (0b00100, 0b00100, 0b11111, 0b01110, 0b01010, 0b10001)),
    'target': (5, (0b01110, 0b10001, 0b10101, 0b10001, 0b01110, 0b00000)),
    'heart':  (5, (0b01010, 0b11111, 0b11111, 0b01110, 0b00100, 0b00000)),
}


# Negrito de rótulo (v3.5): o texto em font6 desenhado 2× (x e x+1) com
# espaçamento 2. M e W têm vãos internos de 1 px que o deslocamento fechava num
# borrão — saem de bitmaps próprios 7×5 (altura das maiúsculas da font6:
# linhas y+1..y+5), pré-decompostos em retângulos (5 chamadas por letra).
_BOLD_ADV = 9   # 7 px + espaçamento 2


def _rect_spans(rows, w):
    """Bitmap (bit alto = esquerda) → retângulos: trechos horizontais de cada
    linha, fundidos na vertical quando se repetem na linha seguinte."""
    out = []
    open_ = {}
    for ry in range(len(rows) + 1):
        row = rows[ry] if ry < len(rows) else 0
        spans = []
        rx = 0
        while rx < w:
            if row & (1 << (w - 1 - rx)):
                s0 = rx
                while rx < w and row & (1 << (w - 1 - rx)):
                    rx += 1
                spans.append((s0, rx - s0))
            else:
                rx += 1
        nxt = {}
        for sp in spans:
            if sp in open_:
                nxt[sp] = open_.pop(sp)
            else:
                nxt[sp] = ry
        for (sx, sw), y0 in open_.items():
            out.append((sx, y0, sw, ry - y0))
        open_ = nxt
    out.sort()
    return tuple(out)


_BOLD_M = _rect_spans((0b1100011, 0b1110111, 0b1101011, 0b1100011, 0b1100011), 7)
_BOLD_W = _rect_spans((0b1100011, 0b1100011, 0b1101011, 0b1110111, 0b1100011), 7)
_BOLD_GLYPHS = {'M': _BOLD_M, 'm': _BOLD_M, 'W': _BOLD_W, 'w': _BOLD_W}


def _bold_measure(text):
    """Largura total (px) de _bold_text — sem o espaçamento final."""
    w = 0
    start = 0
    n = len(text)
    last_run = False
    for i in range(n + 1):
        if i == n or text[i] in _BOLD_GLYPHS:
            if i > start:
                w += _g.measure_text(text[start:i], 1, 2) + 2
                last_run = True
            if i < n:
                w += _BOLD_ADV
                last_run = False
            start = i + 1
    if w == 0:
        return 0
    return w - 2 + (1 if last_run else 0)


def _bold_text(text, x, y, pen):
    """Texto em negrito: trechos font6 (espaçamento 2) desenhados em x e x+1;
    M/W por bitmap. Uma chamada text() por trecho, não por letra."""
    _g.set_pen(pen)
    text_ = _g.text
    meas = _g.measure_text
    rect = _g.rectangle
    cx = x
    start = 0
    n = len(text)
    last_run = False
    for i in range(n + 1):
        if i == n or text[i] in _BOLD_GLYPHS:
            if i > start:
                run = text[start:i]
                text_(run, cx, y, -1, 1, 0, 2)
                text_(run, cx + 1, y, -1, 1, 0, 2)
                cx += meas(run, 1, 2) + 2
                last_run = True
            if i < n:
                for gx, gy, gw, gh in _BOLD_GLYPHS[text[i]]:
                    rect(cx + gx, y + 1 + gy, gw, gh)
                cx += _BOLD_ADV
                last_run = False
            start = i + 1
    if cx == x:
        return 0
    return cx - x - 2 + (1 if last_run else 0)


def _draw_icon(name, x, y):
    ic = _ICONS.get(name)
    if ic is None:
        return False
    w, rows = ic
    rect = _g.rectangle
    for ry in range(len(rows)):
        row = rows[ry]
        for rx in range(w):
            if row & (1 << (w - 1 - rx)):
                rect(x + rx, y + ry, 1, 1)
    return True


def _digest_slot_ms(cfg, slot):
    return int(slot.get('ms') or cfg.get('slot_ms') or _DIGEST_SLOT_MS)


def _draw_digest_slot(cfg, slot, ox, cp, outline):
    """Desenha UM slot deslocado em x (transições). cp = pen factory."""
    set_pen = _g.set_pen
    rect = _g.rectangle
    ol = cp(0, 0, 0) if outline else None
    badge = cfg.get('badge', 0)
    badge_red = cfg.get('badge_red', 0)
    if slot.get('clock'):
        cur_sec = cfg.get('_sync_sec', 0) + _digest_el // 1000
        sub_ms = _digest_el % 1000
        lt = time.localtime(cur_sec)
        dd_mm = _fmt2(lt[2]) + '/' + _fmt2(lt[1])
        hhmm = _fmt2(lt[3]) + ':' + _fmt2(lt[4])
        _txt_outline(dd_mm, ox + max(0, (_W - len(dd_mm) * 6) // 2), 13, 1,
                     cp(95, 90, 75), ol)
        w = _bc_measure(hhmm) * 2
        _bc_outline(hhmm, ox + max(0, (_W - w) // 2), 25, 2, cp(235, 225, 180), ol)
        fill = (_W * (lt[5] * 1000 + sub_ms)) // 60000
        set_pen(cp(55, 50, 42))
        rect(ox, 46, _W, 2)
        if fill > 0:
            set_pen(cp(200, 190, 150))
            rect(ox, 46, min(fill, _W), 2)
        return (200, 190, 150)

    r, g, b = slot.get('r', 0), slot.get('g', 255), slot.get('b', 70)
    if outline:
        set_pen(cp(0, 0, 0))   # faixa do rótulo opaca: rótulo sempre legível
        rect(ox, 0, _W, 11)
    label = str(slot.get('label', ''))[:10]
    icon = slot.get('icon')
    if icon and icon in _ICONS:
        # ícone na cor cheia + rótulo em "negrito" (2 desenhos, 1 px de deslocamento)
        set_pen(cp(r, g, b))
        _draw_icon(icon, ox + 1, 2)
        if label:
            _bold_text(label, ox + 9, 2, cp(r * 3 // 4, g * 3 // 4, b * 3 // 4))
    else:
        set_pen(cp(r // 2, g // 2, b // 2))
        rect(ox + 2, 2, 4, 4)
        if label:
            _g.text(label, ox + 8, 2, -1, 1)
    # badge de incidentes no canto superior direito, sobre placa preta (1 px):
    # colado ao rótulo ele lia como dado ("MRR 2") e cortava rótulo longo.
    # Slot de incidente não leva badge (o próprio slot já é o incidente).
    if badge > 0 and not slot.get('incident'):
        bs = str(badge)
        bw = _g.measure_text(bs, 1)
        bx = ox + _W - 1 - bw
        set_pen(cp(0, 0, 0))
        rect(bx - 1, 2, bw + 2, 7)
        set_pen(cp(255, 150, 30) if not badge_red else cp(255, 40, 40))
        _g.text(bs, bx, 2, -1, 1)
    set_pen(cp(r // 3, g // 3, b // 3))
    rect(ox, 11, _W, 1)

    hero = str(slot.get('hero', ''))[:11]
    if hero:
        hs = _bc_fit_scale(hero, 3)
        w = _bc_measure(hero) * hs
        hy = 12 + max(0, (29 - _BC_FONT_H * hs) // 2)
        _bc_outline(hero, ox + max(0, (_W - w) // 2), hy, hs, cp(r, g, b), ol)

    context = str(slot.get('context', ''))[:10]
    if context:
        cr, cg, cb = (slot.get('cr'), slot.get('cg'), slot.get('cb'))
        pen = cp(cr, cg, cb) if cr is not None else cp(r * 7 // 10, g * 7 // 10, b * 7 // 10)
        _txt_outline(context, ox + max(0, (_W - len(context) * 6) // 2), 43, 1, pen, ol)

    spark = slot.get('spark')
    bp = slot.get('bar_pct', -1)
    if spark and len(spark) > 1:
        # mini-gráfico: até 28 pontos em 56×6 px (rows 49–54), último aceso
        vals = spark[-28:]
        lo, hi = min(vals), max(vals)
        span = (hi - lo) or 1
        step = 56 // (len(vals) - 1) if len(vals) > 1 else 56
        prev = None
        set_pen(cp(r // 3, g // 3, b // 3))
        for i, v in enumerate(vals):
            x = ox + 4 + i * step
            y = 54 - int(((v - lo) * 5) // span)  # valores podem ser float
            if prev is not None:
                _g.line(prev[0], prev[1], x, y)
            prev = (x, y)
        set_pen(cp(r, g, b))
        rect(prev[0] - 1, prev[1] - 1, 2, 2)
    elif bp is not None and bp >= 0:
        set_pen(cp(25, 25, 25))
        rect(ox + 4, 50, _W - 8, 5)
        fw = ((_W - 8) * max(0, min(100, int(bp)))) // 100
        if fw > 0:
            set_pen(cp(r // 2, g // 2, b // 2))
            rect(ox + 4, 50, fw, 5)
    return (r, g, b)


_digest_el = 0


def _render_digest_frame(b_pct):
    """Um quadro do repouso: fundo animado + slot (com transição) + rodapé.
    Tudo por elapsed_ms; campos v3.1 (bg, transition, trans_ms, slot_ms,
    outline, spark, cr/cg/cb, slot.ms, slot.bg) são opcionais."""
    global _digest_el
    cfg = _digest_cfg
    if cfg is None:
        return
    slots = cfg.get('slots') or []
    if not slots:
        return
    cp = _dim_pen(b_pct)
    set_pen = _g.set_pen

    el = time.ticks_diff(time.ticks_ms(), cfg.get('_sync_ticks', 0))
    if el < 0:
        el = 0
    _digest_el = el

    # slot corrente com durações por slot
    durs = [_digest_slot_ms(cfg, s_) for s_ in slots]
    total = sum(durs)
    pos = el % total
    slot_i = 0
    while pos >= durs[slot_i]:
        pos -= durs[slot_i]
        slot_i += 1
    n = len(slots)
    slot = slots[slot_i]
    prev = slots[(slot_i - 1) % n]

    trans = cfg.get('transition', 'push')
    tms = int(cfg.get('trans_ms', _DIGEST_TRANS_MS))
    in_trans = n > 1 and pos < tms and trans != 'cut' and el >= tms
    p = _ease(pos * 1000 // tms) if in_trans else 1000

    bg = slot.get('bg') or cfg.get('bg')
    if in_trans and prev.get('bg') and p < 500:
        bg = prev.get('bg')
    outline = bool(cfg.get('outline', 1)) and bool(bg) and bg.get('mode', 'none') != 'none'

    set_pen(cp(0, 0, 0))
    _g.clear()
    _draw_bg(bg, el, cp)

    if not in_trans:
        accent = _draw_digest_slot(cfg, slot, 0, cp, outline)
    elif trans == 'fade':
        # mergulho no preto: sai até a metade, entra depois (só conteúdo;
        # o fundo segue contínuo)
        if p < 500:
            k = (500 - p) * b_pct // 500
            accent = _draw_digest_slot(cfg, prev, 0, _dim_pen(k), outline)
        else:
            k = (p - 500) * b_pct // 500
            accent = _draw_digest_slot(cfg, slot, 0, _dim_pen(k), outline)
    elif trans == 'wipe':
        edge = _W * p // 1000
        _g.set_clip(edge, 0, _W - edge, _H)
        _draw_digest_slot(cfg, prev, 0, cp, outline)
        _g.set_clip(0, 0, edge, _H)
        if edge > 0:
            set_pen(cp(0, 0, 0))
            _g.clear()
            _draw_bg(bg, el, cp)
            accent = _draw_digest_slot(cfg, slot, 0, cp, outline)
        else:
            accent = (0, 0, 0)
        _g.remove_clip()
        set_pen(cp(255, 255, 255))
        if 0 < edge < _W:
            _g.rectangle(edge, 0, 1, 11)
    elif trans == 'slide':
        # o novo cobre o antigo (o antigo fica parado)
        x = _W - _W * p // 1000
        _g.set_clip(0, 0, x, _H)
        _draw_digest_slot(cfg, prev, 0, cp, outline)
        _g.remove_clip()
        if x < _W:
            _g.set_clip(x, 0, _W - x, _H)
            set_pen(cp(0, 0, 0))
            _g.clear()
            _draw_bg(bg, el, cp)
            accent = _draw_digest_slot(cfg, slot, x, cp, outline)
            _g.remove_clip()
        else:
            accent = (0, 0, 0)
    else:  # push (padrão): os dois andam juntos
        x = _W - _W * p // 1000
        _draw_digest_slot(cfg, prev, x - _W, cp, outline)
        accent = _draw_digest_slot(cfg, slot, x, cp, outline)

    # ── rodapé rows 56-63: ticker ou pontos de posição ──
    ticker = str(cfg.get('ticker', ''))[:60]
    if ticker:
        if outline:
            set_pen(cp(0, 0, 0))
            _g.rectangle(0, 56, _W, 8)
        set_pen(cp(70, 68, 60))
        lw = len(ticker) * 6
        x = -((el * 15 // 1000) % (lw + _W))
        _g.text(ticker, _W + x, 57, -1, 1)
        if x + lw < _W:
            _g.text(ticker, _W + x + lw, 57, -1, 1)
    elif n > 1:
        # pontos da roda colados ao rodapé (rows 61–62, 1 px de folga da
        # borda): atual = traço 4×2 na cor do slot, demais = 2×1 apagados
        total_dots_w = n * 6 - 2
        x0 = (_W - total_dots_w) // 2
        for i in range(n):
            dot_x = x0 + i * 6
            if i == slot_i:
                set_pen(cp(accent[0] // 2, accent[1] // 2, accent[2] // 2))
                _g.rectangle(dot_x, 61, 4, 2)
            else:
                set_pen(cp(55, 53, 48))
                _g.rectangle(dot_x + 1, 62, 2, 1)

    # ── pixel de vida (canto inferior esquerdo): 200ms/s a 30% do accent ──
    if el % 1000 < 200:
        set_pen(cp(accent[0] // 3, accent[1] // 3, accent[2] // 3))
        _g.rectangle(0, 62, 2, 2)


def run_digest(start_frame, count, brightness):
    b_pct = max(0, min(100, int(brightness)))
    t0 = time.ticks_ms()
    for fi in range(count):
        _render_digest_frame(b_pct)
        _c.update()
    ms = time.ticks_diff(time.ticks_ms(), t0)
    print('TEXTFX_MS', ms, 'COUNT', count)
    return ms


def run_batch(mode, start_frame, count, speed, brightness):
    """Render `count` consecutive frames of `mode` and push each to the panel."""
    speed = float(speed)
    b_pct = max(0, min(100, int(brightness)))

    if start_frame == 0:
        global _matrix_cols
        _matrix_cols = None

    ov = _overlay
    W = _W
    H = _H
    set_pen = _g.set_pen
    create_pen = _g.create_pen
    pixel = _g.pixel
    update = _c.update

    t0 = time.ticks_ms()

    if mode == "rainbow":
        pal = _PALETTE
        xhue = _XHUE
        yhue = _YHUE
        for fi in range(count):
            frame = start_frame + fi
            base = int(frame * speed * 256)
            for y in range(H):
                yh = yhue[y]
                yoff = y * W * 4
                for x in range(W):
                    r, g, b = pal[(xhue[x] + yh + base) & 0xFF]
                    if ov is not None:
                        oi = yoff + x * 4
                        if ov[oi + 3] > 0:
                            r = ov[oi]
                            g = ov[oi + 1]
                            b = ov[oi + 2]
                    if b_pct < 100:
                        r = (r * b_pct) // 100
                        g = (g * b_pct) // 100
                        b = (b * b_pct) // 100
                    set_pen(create_pen(r, g, b))
                    pixel(x, y)
            update()
    elif mode == "matrix":
        for fi in range(count):
            _render_matrix(b_pct)
            if ov is not None:
                _apply_overlay(b_pct)
            update()
    else:
        fn = _MODES.get(mode)
        if fn is None:
            print('ERR mode', mode)
            return 0
        for fi in range(count):
            frame = start_frame + fi
            for y in range(H):
                for x in range(W):
                    r, g, b = fn(x, y, frame, speed)
                    if ov is not None:
                        oi = (y * W + x) * 4
                        if ov[oi + 3] > 0:
                            r = ov[oi]
                            g = ov[oi + 1]
                            b = ov[oi + 2]
                    if b_pct < 100:
                        r = (r * b_pct) // 100
                        g = (g * b_pct) // 100
                        b = (b * b_pct) // 100
                    set_pen(create_pen(r, g, b))
                    pixel(x, y)
            update()

    ms = time.ticks_diff(time.ticks_ms(), t0)
    print('BATCH_MS', ms, 'COUNT', count)
    return ms
