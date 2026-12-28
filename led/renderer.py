"""Pillow-based renderer for 64x64 LED matrix display."""

import io
import math
import logging
import random
import colorsys
from pathlib import Path

import requests
from PIL import Image, ImageDraw, ImageFont

from .config import (
    MATRIX_WIDTH,
    MATRIX_HEIGHT,
    DEFAULT_TEXT_COLOR,
    DEFAULT_BG_COLOR,
    DEFAULT_BRIGHTNESS,
    COLOR_PRESETS,
)

logger = logging.getLogger(__name__)

# Cache fonts to avoid reloading
_font_cache = {}


def _get_font(size):
    """Load a TrueType font with caching."""
    size = max(6, size)
    if size in _font_cache:
        return _font_cache[size]
    font_paths = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
    ]
    for fp in font_paths:
        if Path(fp).exists():
            try:
                font = ImageFont.truetype(fp, size)
                _font_cache[size] = font
                return font
            except OSError:
                continue
    font = ImageFont.load_default()
    _font_cache[size] = font
    return font


class Renderer:
    """Renders text, KPI cards, and images for a 64x64 LED matrix."""

    def __init__(self):
        self.width = MATRIX_WIDTH
        self.height = MATRIX_HEIGHT

    def _new_image(self, bg_color=None):
        bg = tuple(bg_color or DEFAULT_BG_COLOR)
        return Image.new("RGB", (self.width, self.height), bg)

    def _apply_brightness(self, image, brightness):
        if brightness >= 100:
            return image
        factor = brightness / 100.0
        pixels = list(image.getdata())
        pixels = [(int(r * factor), int(g * factor), int(b * factor)) for r, g, b in pixels]
        image.putdata(pixels)
        return image

    def _parse_color(self, color):
        if color is None:
            return tuple(DEFAULT_TEXT_COLOR)
        if isinstance(color, str):
            preset = COLOR_PRESETS.get(color)
            if preset:
                return tuple(preset["text"])
            return tuple(DEFAULT_TEXT_COLOR)
        if isinstance(color, (list, tuple)) and len(color) >= 3:
            return tuple(color[:3])
        return tuple(DEFAULT_TEXT_COLOR)

    # ── Text ──────────────────────────────────────────────

    def render_text(self, text, color=None, bg_color=None, scale=1, brightness=DEFAULT_BRIGHTNESS):
        """Render text centered on the display, auto-shrinking font to fit."""
        img = self._new_image(bg_color)
        draw = ImageDraw.Draw(img)

        text_color = self._parse_color(color)
        margin = 4
        max_w = self.width - margin * 2

        # Start at requested size, shrink until text fits
        start_size = max(10, min(56, int((self.width // 6) * scale)))
        font = None
        for size in range(start_size, 8, -1):
            font = _get_font(size)
            bbox = draw.textbbox((0, 0), text, font=font)
            tw = bbox[2] - bbox[0]
            if tw <= max_w:
                break

        bbox = draw.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        x = max(margin, (self.width - tw) // 2)
        y = max(0, (self.height - th) // 2)

        draw.text((x, y), text, fill=text_color, font=font)
        return self._apply_brightness(img, brightness)

    def render_scrolling_text(self, text, color=None, bg_color=None, offset=0, brightness=DEFAULT_BRIGHTNESS):
        """Render text at a horizontal offset for scrolling."""
        img = self._new_image(bg_color)
        draw = ImageDraw.Draw(img)

        font = _get_font(self.width // 6)  # ~21px
        text_color = self._parse_color(color)

        bbox = draw.textbbox((0, 0), text, font=font)
        th = bbox[3] - bbox[1]
        y = (self.height - th) // 2

        draw.text((offset, y), text, fill=text_color, font=font)
        return self._apply_brightness(img, brightness)

    def get_text_width(self, text, scale=1):
        """Get the pixel width of rendered text."""
        base_size = self.width // 6
        font_size = max(10, min(50, int(base_size * scale)))
        font = _get_font(font_size)
        dummy = Image.new("RGB", (1, 1))
        draw = ImageDraw.Draw(dummy)
        bbox = draw.textbbox((0, 0), text, font=font)
        return bbox[2] - bbox[0]

    def compute_text_layout(self, text, scale=1, min_font=9):
        """Decide whether text fits statically or needs to scroll. Pure measurement.

        Returns {'strategy': 'static'|'scroll', 'font_size': N, 'text_width': N}.
        Mirrors the shrink loop in render_text() so the decision matches what
        render_text() would actually pick. Single source of truth for the
        fit_mode:"auto" dispatch in app.py.
        """
        margin = 4
        max_w = self.width - margin * 2
        start_size = max(10, min(56, int((self.width // 6) * scale)))
        dummy = Image.new("RGB", (1, 1))
        draw = ImageDraw.Draw(dummy)
        for size in range(start_size, min_font - 1, -1):
            font = _get_font(size)
            bbox = draw.textbbox((0, 0), text, font=font)
            tw = bbox[2] - bbox[0]
            if tw <= max_w:
                return {"strategy": "static", "font_size": size, "text_width": tw}
        # Didn't fit even at min_font → scroll is the only way to show it all.
        font = _get_font(min_font)
        bbox = draw.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        return {"strategy": "scroll", "font_size": min_font, "text_width": tw}

    def compute_overlay_fit(self, text, min_font=9):
        """Same shape as compute_text_layout, but for the kpi_overlay shrink range.

        render_kpi_overlay() shrinks 30→9; this mirrors that so app.py can
        decide whether the bottom line of a kpi_wall fits statically or must
        scroll. Returns {'strategy': 'static'|'scroll', 'font_size': N, 'text_width': N}.
        """
        if not text:
            return {"strategy": "static", "font_size": 30, "text_width": 0}
        margin = 2
        max_w = self.width - margin * 2
        dummy = Image.new("RGB", (1, 1))
        draw = ImageDraw.Draw(dummy)
        for size in range(30, min_font - 1, -1):
            font = _get_font(size)
            bbox = draw.textbbox((0, 0), text, font=font)
            tw = bbox[2] - bbox[0]
            if tw <= max_w:
                return {"strategy": "static", "font_size": size, "text_width": tw}
        font = _get_font(min_font)
        bbox = draw.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        return {"strategy": "scroll", "font_size": min_font, "text_width": tw}

    # ── Text Effects ──────────────────────────────────────

    # Each effect returns (image, is_done) — is_done=True means the effect
    # has finished its animation and should hold the last frame.

    def render_text_effect(self, effect, text, frame, color=None, bg_color=None,
                           brightness=DEFAULT_BRIGHTNESS, **kwargs):
        """Dispatch to the right text effect renderer."""
        handlers = {
            "typewriter": self._fx_typewriter,
            "flash": self._fx_flash,
            "rain": self._fx_rain,
            "wave": self._fx_wave,
            "bounce": self._fx_bounce,
            "glitch": self._fx_glitch,
            "zoom": self._fx_zoom,
            "explode": self._fx_explode,
            "scanner": self._fx_scanner,
            "matrix": self._fx_matrix,
        }
        handler = handlers.get(effect)
        if handler:
            return handler(text, frame, color, bg_color, brightness, **kwargs)
        # Fallback: static text
        return self.render_text(text, color=color, bg_color=bg_color, brightness=brightness), True

    def _fit_text_centered(self, text, font_size, color, bg_color=None):
        """Helper: render text centered at a given font size, returns (img, draw, bbox)."""
        img = self._new_image(bg_color)
        draw = ImageDraw.Draw(img)
        font = _get_font(font_size)
        margin = 4
        max_w = self.width - margin * 2
        for size in range(font_size, 8, -1):
            font = _get_font(size)
            bbox = draw.textbbox((0, 0), text, font=font)
            if bbox[2] - bbox[0] <= max_w:
                break
        bbox = draw.textbbox((0, 0), text, font=font)
        return img, draw, font, bbox

    def _fx_typewriter(self, text, frame, color, bg_color, brightness, **kw):
        """Characters appear one by one with a blinking cursor."""
        chars_shown = min(frame, len(text))
        visible = text[:chars_shown]
        img, draw, font, bbox = self._fit_text_centered(text, self.width // 4, color, bg_color)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]

        # Draw visible portion
        vis_bbox = draw.textbbox((0, 0), visible, font=font)
        vis_w = vis_bbox[2] - vis_bbox[0]
        # Use the full text's x center as anchor
        full_x = max(4, (self.width - tw) // 2)
        y = max(0, (self.height - th) // 2)
        draw.text((full_x, y), visible, fill=self._parse_color(color), font=font)

        # Blinking cursor
        if frame % 2 == 0 and chars_shown < len(text):
            cx = full_x + vis_w + 1
            cy = y
            draw.rectangle([cx, cy, cx + 2, cy + th - 2], fill=self._parse_color(color))

        return self._apply_brightness(img, brightness), chars_shown >= len(text)

    def _fx_flash(self, text, frame, color, bg_color, brightness, **kw):
        """Text flashes on and off, getting faster."""
        # Flash pattern: slow start, speed up, then stay on
        if frame < 4:
            on = frame % 2 == 1
        elif frame < 8:
            on = frame % 2 == 0
        elif frame < 12:
            on = True
        else:
            on = frame % 3 != 0  # occasional flicker

        if not on:
            return self._new_image(bg_color), False
        img = self.render_text(text, color=color, bg_color=bg_color)
        return self._apply_brightness(img, brightness), frame >= 14

    def _fx_rain(self, text, frame, color, bg_color, brightness, **kw):
        """Characters fall from the top, one by one, stacking into place."""
        img, draw, font, bbox = self._fit_text_centered(text, self.width // 4, color, bg_color)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        base_x = max(4, (self.width - tw) // 2)
        base_y = max(0, (self.height - th) // 2)
        text_color = self._parse_color(color)

        # Each character has its own drop animation (3 frames to settle)
        for i, ch in enumerate(text):
            char_start = i * 2
            char_frame = frame - char_start
            if char_frame < 0:
                continue
            if char_frame >= 3:
                # Settled
                ch_bbox = draw.textbbox((0, 0), text[:i], font=font)
                ch_x = base_x + ch_bbox[2] - ch_bbox[0]
                draw.text((ch_x, base_y), ch, fill=text_color, font=font)
            else:
                # Falling
                ch_bbox = draw.textbbox((0, 0), text[:i], font=font)
                ch_x = base_x + ch_bbox[2] - ch_bbox[0]
                fall_y = base_y - (3 - char_frame) * 12
                dim = tuple(max(0, c // (4 - char_frame)) for c in text_color)
                draw.text((ch_x, fall_y), ch, fill=dim, font=font)

        done = frame >= len(text) * 2 + 3
        return self._apply_brightness(img, brightness), done

    def _fx_wave(self, text, frame, color, bg_color, brightness, **kw):
        """Text with a sine wave vertical distortion per character."""
        img, draw, font, _ = self._fit_text_centered(text, self.width // 5, color, bg_color)
        text_color = self._parse_color(color)
        th = draw.textbbox((0, 0), text, font=font)[3]
        char_h = draw.textbbox((0, 0), "Ay", font=font)[3] - draw.textbbox((0, 0), "Ay", font=font)[1]
        base_y = max(0, (self.height - char_h) // 2)

        x = 4
        for i, ch in enumerate(text):
            wave_offset = int(math.sin((i * 0.8) + frame * 0.4) * 6)
            hue_shift = (i * 0.1 + frame * 0.05) % 1.0
            r, g, b = colorsys.hsv_to_rgb(hue_shift, 0.8, 1.0)
            ch_color = (int(r * 255), int(g * 255), int(b * 255))
            draw.text((x, base_y + wave_offset), ch, fill=ch_color, font=font)
            cw = draw.textbbox((0, 0), ch, font=font)[2]
            x += cw

        return self._apply_brightness(img, brightness), False  # loops forever

    def _fx_bounce(self, text, frame, color, bg_color, brightness, **kw):
        """Text bounces up and down like a ball."""
        img, draw, font, bbox = self._fit_text_centered(text, self.width // 4, color, bg_color)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        x = max(4, (self.width - tw) // 2)
        base_y = max(0, (self.height - th) // 2)

        # Bounce: parabolic arc
        bounce = abs(math.sin(frame * 0.3)) * 10
        draw.text((x, base_y - int(bounce)), text, fill=self._parse_color(color), font=font)

        return self._apply_brightness(img, brightness), False  # loops

    def _fx_glitch(self, text, frame, color, bg_color, brightness, **kw):
        """Text with random horizontal slice displacement."""
        img = self.render_text(text, color=color, bg_color=bg_color)

        # Glitch every few frames
        if frame % 4 < 2:
            pixels = img.load()
            text_color = self._parse_color(color)
            for _ in range(3):
                y = random.randint(0, self.height - 1)
                h = random.randint(2, 6)
                shift = random.randint(-8, 8)
                for dy in range(min(h, self.height - y)):
                    row = [pixels[x, y + dy] for x in range(self.width)]
                    for x in range(self.width):
                        src = (x - shift) % self.width
                        pixels[x, y + dy] = row[src]

        return self._apply_brightness(img, brightness), False  # loops

    def _fx_zoom(self, text, frame, color, bg_color, brightness, **kw):
        """Text zooms in from tiny to full size."""
        # 8 frames to zoom in, then hold
        zoom_frame = min(frame, 8)
        progress = zoom_frame / 8.0
        font_size = max(6, int(progress * self.width // 4))

        img = self._new_image(bg_color)
        draw = ImageDraw.Draw(img)
        font = _get_font(font_size)
        text_color = self._parse_color(color)

        bbox = draw.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        x = max(0, (self.width - tw) // 2)
        y = max(0, (self.height - th) // 2)
        draw.text((x, y), text, fill=text_color, font=font)

        return self._apply_brightness(img, brightness), frame >= 8

    def _fx_explode(self, text, frame, color, bg_color, brightness, **kw):
        """Text appears, then pixel chunks scatter outward."""
        # Phase 1 (frame 0-3): text solid
        # Phase 2 (frame 4+): scatter
        if frame < 4:
            img = self.render_text(text, color=color, bg_color=bg_color)
            return self._apply_brightness(img, brightness), False

        # Render base text, then scatter pixels
        base = self.render_text(text, color=color, bg_color=bg_color)
        base_pixels = base.load()
        img = self._new_image(bg_color)
        pixels = img.load()
        scatter = frame - 4

        for y in range(self.height):
            for x in range(self.width):
                r, g, b = base_pixels[x, y]
                if r == 0 and g == 0 and b == 0:
                    continue
                # Scatter outward from center
                cx, cy = self.width // 2, self.height // 2
                dx = x - cx
                dy = y - cy
                dist = max(1, math.sqrt(dx * dx + dy * dy))
                nx = int(x + dx / dist * scatter * 3)
                ny = int(y + dy / dist * scatter * 3)
                # Fade out
                fade = max(0, 1.0 - scatter * 0.15)
                if 0 <= nx < self.width and 0 <= ny < self.height and fade > 0:
                    pixels[nx, ny] = (int(r * fade), int(g * fade), int(b * fade))

        done = scatter > 8
        return self._apply_brightness(img, brightness), done

    def _fx_scanner(self, text, frame, color, bg_color, brightness, **kw):
        """Text revealed by a scanning line moving left to right."""
        img, draw, font, bbox = self._fit_text_centered(text, self.width // 4, color, bg_color)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        x = max(4, (self.width - tw) // 2)
        y = max(0, (self.height - th) // 2)
        text_color = self._parse_color(color)

        # Draw full text
        draw.text((x, y), text, fill=text_color, font=font)

        # Black mask with scanning reveal
        scan_x = int((frame / 12.0) * self.width)
        # Cover everything to the right of scan line
        for sy in range(self.height):
            for sx in range(min(scan_x + 3, self.width), self.width):
                img.putpixel((sx, sy), tuple(bg_color or DEFAULT_BG_COLOR))

        # Bright scan line
        if scan_x < self.width:
            for sy in range(self.height):
                for dx in range(-1, 2):
                    lx = scan_x + dx
                    if 0 <= lx < self.width:
                        r, g, b = img.getpixel((lx, sy))
                        img.putpixel((lx, sy), (min(255, r + 80), min(255, g + 80), min(255, b + 80)))

        return self._apply_brightness(img, brightness), scan_x >= self.width

    def _fx_matrix(self, text, frame, color, bg_color, brightness, **kw):
        """Matrix-style rain of characters with the target text highlighted."""
        img = self._new_image(bg_color or [0, 4, 0])
        draw = ImageDraw.Draw(img)
        font = _get_font(8)
        text_color = self._parse_color(color)

        # Falling rain columns
        random.seed(frame // 3)  # Slow change
        cols = self.width // 6
        for col in range(cols):
            x = col * 6
            speed = random.randint(1, 3)
            offset = (frame * speed + col * 7) % (self.height + 20) - 10
            trail_len = random.randint(4, 10)
            for t in range(trail_len):
                cy = offset - t * 6
                if 0 <= cy < self.height:
                    fade = max(0.1, 1.0 - t / trail_len)
                    green = int(fade * 180)
                    ch = random.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#$%")
                    draw.text((x, cy), ch, fill=(0, green, 0), font=font)

        # Draw the actual text bright in the center (appears frame 5+)
        if frame >= 5:
            alpha = min(1.0, (frame - 5) / 5.0)
            big_font = _get_font(self.width // 5)
            bbox = draw.textbbox((0, 0), text, font=big_font)
            tw = bbox[2] - bbox[0]
            th = bbox[3] - bbox[1]
            tx = max(0, (self.width - tw) // 2)
            ty = max(0, (self.height - th) // 2)
            bright_color = tuple(int(c * alpha) for c in text_color)
            draw.text((tx, ty), text, fill=bright_color, font=big_font)

        return self._apply_brightness(img, brightness), frame >= 15

    # ── KPI Card ──────────────────────────────────────────

    def render_kpi(self, label, value, subtitle="", color="green", bar_pct=None, brightness=DEFAULT_BRIGHTNESS):
        """Render a KPI card for 64x64 display.

        Layout:
          Row  0-9:  Label with colored dot + separator line
          Row 11-40: Large value (auto-sized)
          Row 43-52: Subtitle
          Row 55-60: Optional progress bar
        """
        if isinstance(color, str) and color in COLOR_PRESETS:
            preset = COLOR_PRESETS[color]
        else:
            text_color = self._parse_color(color)
            preset = {
                "text": list(text_color),
                "bg": [2, 2, 2],
                "accent": [c // 2 for c in text_color],
            }

        img = Image.new("RGB", (self.width, self.height), tuple(preset["bg"]))
        draw = ImageDraw.Draw(img)

        accent = tuple(preset["accent"])
        text_col = tuple(preset["text"])

        # ── Label row ──
        label_font = _get_font(10)
        draw.ellipse([2, 2, 8, 8], fill=accent)
        draw.text((10, 1), label.upper()[:10], fill=accent, font=label_font)
        draw.line([(0, 11), (self.width - 1, 11)], fill=accent, width=1)

        # ── Value (auto-sized to fit) ──
        margin = 4
        max_w = self.width - margin * 2
        for size in [24, 20, 18, 16, 14, 12, 10]:
            value_font = _get_font(size)
            bbox = draw.textbbox((0, 0), value, font=value_font)
            tw = bbox[2] - bbox[0]
            if tw <= max_w:
                break

        th = bbox[3] - bbox[1]
        vx = max(margin, (self.width - tw) // 2)
        # Center value in rows 11-41
        vy = 11 + (30 - th) // 2
        draw.text((vx, vy), value, fill=text_col, font=value_font)

        # ── Subtitle ──
        if subtitle:
            sub_font = _get_font(9)
            bbox = draw.textbbox((0, 0), subtitle, font=sub_font)
            sw = bbox[2] - bbox[0]
            sx = max(margin, (self.width - sw) // 2)
            dimmed = tuple(max(1, c // 2) for c in preset["text"])
            draw.text((sx, 43), subtitle, fill=dimmed, font=sub_font)

        # ── Progress bar ──
        if bar_pct is not None:
            bar_pct = max(0, min(100, bar_pct))
            bar_y = 55
            bar_h = 5
            bar_w = self.width - 8
            draw.rectangle([4, bar_y, 4 + bar_w, bar_y + bar_h], fill=(15, 15, 15))
            fill_w = int(bar_w * bar_pct / 100)
            if fill_w > 0:
                draw.rectangle([4, bar_y, 4 + fill_w, bar_y + bar_h], fill=accent)

        return self._apply_brightness(img, brightness)

    # ── KPI with Clock ────────────────────────────────────

    def render_kpi_clock_frame(self, value, amount="", color="green",
                               bar_pct=None, brightness=DEFAULT_BRIGHTNESS,
                               frame=0, label="KPI", flash=False):
        """Render one frame of a KPI card with a pulsing timestamp in the middle.

        Layout (64x64):
          Row  0-10:  Label row with colored dot + separator
          Row 12-30:  Big value (auto-fit, top-anchored)
          Row 32-37:  Date line (dd/MM/yyyy)
          Row 38-44:  Time line (HH:mm:ss)
          Row 46-53:  Amount (smaller line, bottom)
          Row 55-60:  Optional progress bar

        The timestamp is split across two rows because the full 19-char
        `dd/MM/yyyy-HH:mm:ss` string cannot fit at any readable font on a
        64px-wide panel (it's ~100px even at 8pt).

        Flash semantics (passed in by the worker):
          flash=False → timestamp drawn in dim accent color (default state)
          flash=True  → timestamp drawn in full text color (brief bright pulse)

        The worker drives `flash` from real-second changes so the pulse is
        tied to actual time progress, not arbitrary frame counting. Label,
        value, amount, and bar never flash — only the timestamp.
        """
        if isinstance(color, str) and color in COLOR_PRESETS:
            preset = COLOR_PRESETS[color]
        else:
            text_color = self._parse_color(color)
            preset = {
                "text": list(text_color),
                "bg": [2, 2, 2],
                "accent": [c // 2 for c in text_color],
            }

        img = Image.new("RGB", (self.width, self.height), tuple(preset["bg"]))
        draw = ImageDraw.Draw(img)
        accent = tuple(preset["accent"])
        text_col = tuple(preset["text"])

        # ── Label row ──
        label_font = _get_font(10)
        draw.ellipse([2, 2, 8, 8], fill=accent)
        draw.text((10, 1), label.upper()[:10], fill=accent, font=label_font)
        draw.line([(0, 11), (self.width - 1, 11)], fill=accent, width=1)

        margin = 4
        max_w = self.width - margin * 2

        # ── Big value (top-anchored, rows 12-30) ──
        value_str = str(value)
        value_font = _get_font(20)
        for size in [20, 18, 16, 14, 12, 10]:
            value_font = _get_font(size)
            bbox = draw.textbbox((0, 0), value_str, font=value_font)
            if bbox[2] - bbox[0] <= max_w:
                break
        bbox = draw.textbbox((0, 0), value_str, font=value_font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        vx = max(margin, (self.width - tw) // 2)
        vy = 12 + max(0, (18 - th) // 2)
        draw.text((vx, vy), value_str, fill=text_col, font=value_font)

        # ── Timestamp band: date row (rows 32-37) + time row (rows 38-44) ──
        # Split because the full 19-char string overflows 64px. Pulse (flash)
        # is contained to these two rows only — label/value/amount/bar stay
        # solid. Default = dim accent; on each real-second change the worker
        # passes flash=True and we brighten to full text color for one frame.
        ts_color = text_col if flash else accent

        import time as _time
        date_str = _time.strftime("%d/%m/%Y")
        time_str = _time.strftime("%H:%M:%S")

        def _fit(text, start_size, min_size, row_h):
            """Largest font in [min_size..start_size] that fits max_w."""
            chosen = _get_font(min_size)
            chosen_bb = draw.textbbox((0, 0), text, font=chosen)
            for size in range(start_size, min_size - 1, -1):
                f = _get_font(size)
                bb = draw.textbbox((0, 0), text, font=f)
                if bb[2] - bb[0] <= max_w:
                    chosen, chosen_bb = f, bb
                    break
            w = chosen_bb[2] - chosen_bb[0]
            h = chosen_bb[3] - chosen_bb[1]
            return chosen, w, h

        # Date row (rows 32-37, ~6px tall)
        d_font, dw, dh = _fit(date_str, start_size=10, min_size=7, row_h=6)
        dx = max(margin, (self.width - dw) // 2)
        dy = 32 + max(0, (6 - dh) // 2)
        draw.text((dx, dy), date_str, fill=ts_color, font=d_font)

        # Time row (rows 38-44, ~7px tall) — slightly larger, it's the live part
        t_font, tw_, th_ = _fit(time_str, start_size=11, min_size=8, row_h=7)
        tx = max(margin, (self.width - tw_) // 2)
        ty = 38 + max(0, (7 - th_) // 2)
        draw.text((tx, ty), time_str, fill=ts_color, font=t_font)

        # ── Amount (rows 46-53) ──
        if amount:
            amount_str = str(amount)
            sub_font = _get_font(8)
            for size in [11, 10, 9, 8]:
                f = _get_font(size)
                bb = draw.textbbox((0, 0), amount_str, font=f)
                if bb[2] - bb[0] <= max_w:
                    sub_font = f
                    break
            bb = draw.textbbox((0, 0), amount_str, font=sub_font)
            sw = bb[2] - bb[0]
            sh = bb[3] - bb[1]
            sx = max(margin, (self.width - sw) // 2)
            sy = 46 + max(0, (7 - sh) // 2)
            dimmed = tuple(max(1, c // 2) for c in preset["text"])
            draw.text((sx, sy), amount_str, fill=dimmed, font=sub_font)

        # ── Progress bar (rows 55-60) ──
        if bar_pct is not None:
            bar_pct = max(0, min(100, bar_pct))
            bar_y = 55
            bar_h = 5
            bar_w = self.width - 8
            draw.rectangle([4, bar_y, 4 + bar_w, bar_y + bar_h], fill=(15, 15, 15))
            fill_w = int(bar_w * bar_pct / 100)
            if fill_w > 0:
                draw.rectangle([4, bar_y, 4 + fill_w, bar_y + bar_h], fill=accent)

        return self._apply_brightness(img, brightness)

    def render_bc_status_frame(self, mrr, count, color="green", count_color="orange",
                               brightness=DEFAULT_BRIGHTNESS, flash=False):
        """Pi-side preview-only render of one dual_status frame.

        Mirrors what the Pico draws natively (animator._render_bc_status_frame)
        so /api/preview stays accurate. Layout (64×64, matrix bg, bold numbers):
          - matrix rain bg (dim green, animated with wall-clock time)
          - MRR   rows 0–23   mono double-bold, mrr_color (centered)
          - date  rows 24–31  constant dim color (NO flash)
          - time  rows 32–39  flashes bright/dim (~1Hz)
          - count rows 40–63  mono double-bold, count_color (centered)
        """
        mrr_col = self._parse_color(color)
        cnt_col = self._parse_color(count_color)
        # Warm-white timestamp — contrasts with green matrix bg where the
        # old dim-MRR accent used to blend in.
        ts_bright = (235, 225, 180)
        ts_dim = (110, 105, 85)

        # ── Background: matrix rain preview (advances with wall-clock) ──
        import time as _time
        matrix_frame = int(_time.time() * 8) % 1000
        img = self._draw_matrix_preview(matrix_frame)
        # Dim the matrix to ~30% so the content pops.
        img = self._apply_brightness(img, 30)
        draw = ImageDraw.Draw(img)

        # Format the timestamp in the Pi's local timezone — matches what the
        # Pico displays (Pi sends a local-shifted epoch so Pico's UTC
        # interpretation yields local time).
        _lt = _time.localtime()
        date_str = f"{_lt.tm_mday:02d}/{_lt.tm_mon:02d}/{_lt.tm_year:04d}"
        time_str = f"{_lt.tm_hour:02d}:{_lt.tm_min:02d}:{_lt.tm_sec:02d}"

        def _mono(size):
            # Monospace bold — matches the Pico's LCD-style bitmap font.
            for fp in (
                "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
                "/usr/share/fonts/liberation/LiberationMono-Bold.ttf",
                "/usr/share/fonts/truetype/freefont/FreeMonoBold.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            ):
                if Path(fp).exists():
                    try:
                        return ImageFont.truetype(fp, size)
                    except OSError:
                        continue
            return _get_font(size)

        def _fit_size(text, start, min_size=8, max_w=None):
            max_w = max_w or (self.width - 4)
            for size in range(start, min_size - 1, -1):
                f = _mono(size)
                bb = draw.textbbox((0, 0), text, font=f)
                if bb[2] - bb[0] <= max_w:
                    return f, bb
            f = _mono(min_size)
            return f, draw.textbbox((0, 0), text, font=f)

        def _center_in(text, f, region_y, region_h, col, bold=False):
            bb = draw.textbbox((0, 0), text, font=f)
            w = bb[2] - bb[0]
            h = bb[3] - bb[1]
            x = max(2, (self.width - w) // 2)
            y = region_y + max(0, (region_h - h) // 2)
            draw.text((x, y), text, fill=col, font=f)
            if bold:
                # Double-stroke: shift 1px right + 1px down — thickens glyphs.
                draw.text((x + 1, y),     text, fill=col, font=f)
                draw.text((x,     y + 1), text, fill=col, font=f)
                draw.text((x + 1, y + 1), text, fill=col, font=f)

        # MRR (rows 0–23, big mono double-bold, mrr_color)
        mrr_str = str(mrr)
        if mrr_str:
            mrr_font, _ = _fit_size(mrr_str, start=26, min_size=10)
            _center_in(mrr_str, mrr_font, 0, 24, mrr_col, bold=True)

        # Date — constant dim warm-white (NO flash), rows 24–31
        date_font, _ = _fit_size(date_str, start=11, min_size=7)
        _center_in(date_str, date_font, 24, 8, ts_dim)

        # Time — flashes, rows 32–39
        time_col = ts_bright if flash else ts_dim
        time_font, _ = _fit_size(time_str, start=11, min_size=7)
        _center_in(time_str, time_font, 32, 8, time_col)

        # Customer count (rows 40–63, big mono double-bold, count_color)
        count_str = str(count)
        if count_str:
            count_font, _ = _fit_size(count_str, start=26, min_size=10)
            _center_in(count_str, count_font, 40, 24, cnt_col, bold=True)

        # Apply the user-requested brightness on top of the dimmed matrix.
        # Since matrix was already at 30%, this scales the whole composite.
        return self._apply_brightness(img, brightness)

    # ── Text overlay (RGBA, for animation backgrounds) ────

    def render_text_overlay(self, text, color=None, scale=1, outline=True):
        """Render text on a transparent canvas. Returns 64x64 RGBA.

        Used as an overlay composited on top of a Pico-side animation, so
        only the text glyphs (and optional 1-px outline) are opaque.
        """
        img = Image.new("RGBA", (self.width, self.height), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        text_color = self._parse_color(color)
        margin = 4
        max_w = self.width - margin * 2

        start_size = max(10, min(56, int((self.width // 6) * scale)))
        font = _get_font(start_size)
        for size in range(start_size, 8, -1):
            font = _get_font(size)
            bbox = draw.textbbox((0, 0), text, font=font)
            if bbox[2] - bbox[0] <= max_w:
                break

        bbox = draw.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        x = max(margin, (self.width - tw) // 2)
        y = max(0, (self.height - th) // 2)

        if outline:
            # Cheap 1-px black outline so text is readable on any animation bg
            for dx, dy in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
                draw.text((x + dx, y + dy), text, fill=(0, 0, 0, 255), font=font)
        draw.text((x, y), text, fill=(*text_color, 255), font=font)
        return img

    def render_kpi_overlay(self, top="", bottom="", top_color=None, bottom_color=None):
        """Render a KPI-wall overlay: big text top-left + big text bottom-right
        on a transparent 64x64 RGBA canvas.

        Composited over a Pico-side animation (e.g. matrix rain), so only the
        glyphs and a 1-px black outline are opaque. Colors accept preset names
        ("green", "red", …) or RGB lists, via _parse_color.
        """
        img = Image.new("RGBA", (self.width, self.height), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        margin = 2
        max_w = self.width - margin * 2

        def _fit_font(text):
            # Largest font size whose rendered width fits max_w.
            for size in range(30, 9, -1):
                f = _get_font(size)
                bb = draw.textbbox((0, 0), text, font=f)
                if bb[2] - bb[0] <= max_w:
                    return f, bb
            f = _get_font(9)
            return f, draw.textbbox((0, 0), text, font=f)

        def _draw(text, color, h_anchor, v_anchor):
            if not text:
                return
            f, bb = _fit_font(text)
            # Anchor the visible glyph box (not the pen origin) to the edge.
            if h_anchor == "left":
                x = margin - bb[0]
            else:  # right
                x = (self.width - margin) - bb[2]
            if v_anchor == "top":
                y = margin - bb[1]
            else:  # bottom
                y = (self.height - margin) - bb[3]
            for dx, dy in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
                draw.text((x + dx, y + dy), text, fill=(0, 0, 0, 255), font=f)
            draw.text((x, y), text, fill=(*color, 255), font=f)

        _draw(top, self._parse_color(top_color), "left", "top")
        _draw(bottom, self._parse_color(bottom_color), "right", "bottom")
        return img

    def render_kpi_wall_scroll_frame(self, top, bottom, top_color, bottom_color,
                                     bg_mode, bg_speed, brightness, frame,
                                     scroll_speed=2):
        """Render one frame of a KPI wall where the bottom line scrolls.

        The top line is the hero metric — drawn static and fitted (same path as
        render_kpi_overlay). The bottom line is context that didn't fit at any
        font size ≥ min_font, so it marquee-scrolls along the bottom row.

        This is the Pi-side fallback path (used when compute_overlay_fit()
        decides 'scroll' for the bottom). It renders the bg frame Pi-side too,
        so the whole composite is driven from the display_worker tick loop.
        """
        # 1. Background animation frame.
        base = self.render_animation_frame(
            mode=bg_mode, frame_num=frame,
            speed=bg_speed, brightness=brightness,
        ).convert("RGBA")

        # 2. Top text static — reuse the overlay drawer with bottom="".
        if top:
            top_overlay = self.render_kpi_overlay(
                top=top, bottom="",
                top_color=top_color, bottom_color=top_color,
            )
            base.alpha_composite(top_overlay)

        # 3. Bottom text scrolling at the min font size, bottom-anchored.
        if bottom:
            bcolor = self._parse_color(bottom_color)
            font = _get_font(9)
            draw = ImageDraw.Draw(base)
            bbox = draw.textbbox((0, 0), bottom, font=font)
            tw = bbox[2] - bbox[0]
            th = bbox[3] - bbox[1]
            # Marquee: enter from the right, exit left, wrap around.
            cycle = self.width + tw
            offset = self.width - (frame * scroll_speed) % cycle
            y = self.height - th - 2
            for dx, dy in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
                draw.text((offset + dx, y + dy), bottom, fill=(0, 0, 0, 255), font=font)
            draw.text((offset, y), bottom, fill=(*bcolor, 255), font=font)

        return base.convert("RGB")

    # ── Image ─────────────────────────────────────────────

    def render_image(self, image_source, brightness=DEFAULT_BRIGHTNESS):
        """Render an image from file path, URL, or PIL Image."""
        if isinstance(image_source, Image.Image):
            img = image_source
        elif isinstance(image_source, str) and image_source.startswith(("http://", "https://")):
            response = requests.get(image_source, timeout=15)
            response.raise_for_status()
            img = Image.open(io.BytesIO(response.content))
        else:
            img = Image.open(str(image_source))

        img = img.convert("RGB")
        # NEAREST preserves pixel-perfect colors for pixel art and avoids
        # the muddy intermediate colors LANCZOS creates when downscaling.
        # On a 64x64 LED panel there's no benefit to anti-aliasing.
        img = img.resize((self.width, self.height), Image.NEAREST)
        return self._apply_brightness(img, brightness)

    # ── Animations ────────────────────────────────────────

    def render_animation_frame(self, mode, frame_num, speed=0.05, brightness=DEFAULT_BRIGHTNESS):
        """Render a single frame of an animation mode."""
        img = self._new_image()
        pixels = img.load()

        if mode == "rainbow":
            self._draw_rainbow(pixels, frame_num, speed)
        elif mode == "sparkle":
            self._draw_sparkle(pixels, frame_num)
        elif mode == "fire":
            self._draw_fire(pixels, frame_num)
        elif mode == "diagonal_stripes":
            self._draw_diagonal_stripes(pixels, frame_num, speed)
        elif mode == "solid":
            self._draw_solid(pixels, frame_num, speed)
        elif mode == "heartbeat":
            self._draw_heartbeat(pixels, frame_num)
        elif mode == "matrix":
            # Pi-side approximation for the dashboard preview only — the actual
            # panel render runs on the Pico via animator.py for max fps.
            img = self._draw_matrix_preview(frame_num)
            return self._apply_brightness(img, brightness)
        else:
            logger.warning(f"Unknown animation mode: {mode}")

        return self._apply_brightness(img, brightness)

    def _draw_rainbow(self, pixels, frame, speed):
        for y in range(self.height):
            for x in range(self.width):
                hue = (x / self.width + y / self.height + frame * speed) % 1.0
                r, g, b = colorsys.hsv_to_rgb(hue, 1.0, 1.0)
                pixels[x, y] = (int(r * 255), int(g * 255), int(b * 255))

    def _draw_sparkle(self, pixels, frame):
        import random
        random.seed(frame)
        for y in range(self.height):
            for x in range(self.width):
                if random.random() < 0.03:
                    v = random.randint(100, 255)
                    pixels[x, y] = (v, v, v)

    def _draw_fire(self, pixels, frame):
        for y in range(self.height):
            for x in range(self.width):
                heat = max(0, 1.0 - y / self.height)
                heat = heat * (0.7 + 0.3 * math.sin(x * 0.3 + frame * 0.15))
                pixels[x, y] = (
                    max(0, int(min(255, heat * 255))),
                    max(0, int(min(255, heat * 120))),
                    max(0, int(min(255, heat * 20))),
                )

    def _draw_diagonal_stripes(self, pixels, frame, speed):
        for y in range(self.height):
            for x in range(self.width):
                stripe = (x + y + int(frame * speed * 20)) % 16
                if stripe < 8:
                    hue = ((x + y) / (self.width + self.height) + frame * speed) % 1.0
                    r, g, b = colorsys.hsv_to_rgb(hue, 0.8, 0.8)
                    pixels[x, y] = (int(r * 255), int(g * 255), int(b * 255))

    def _draw_solid(self, pixels, frame, speed):
        hue = (frame * speed * 0.5) % 1.0
        r, g, b = colorsys.hsv_to_rgb(hue, 0.8, 0.6)
        color = (int(r * 255), int(g * 255), int(b * 255))
        for y in range(self.height):
            for x in range(self.width):
                pixels[x, y] = color

    def _draw_matrix_preview(self, frame):
        """Cheap Pi-side approximation of the Pico matrix mode for dashboard preview."""
        img = self._new_image([0, 4, 0])
        draw = ImageDraw.Draw(img)
        font = _get_font(8)
        cols = self.width // 6
        random.seed(frame // 3)
        chars = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789@#$"
        for col in range(cols):
            x = col * 6
            speed = random.randint(1, 3)
            head_y = (frame * speed + col * 7) % (self.height + 20) - 10
            trail_len = random.randint(4, 10)
            for t in range(trail_len):
                cy = head_y - t * 6
                if 0 <= cy < self.height:
                    if t == 0:
                        color = (220, 255, 220)
                    else:
                        fade = max(0.1, 1.0 - t / trail_len)
                        color = (0, int(fade * 180), 0)
                    ch = random.choice(chars)
                    draw.text((x, cy), ch, fill=color, font=font)
        return img

    def _draw_heartbeat(self, pixels, frame):
        pulse = abs(math.sin(frame * 0.3))
        beat = math.sin(frame * 0.8)
        if beat > 0.8:
            pulse = 1.0
        elif beat > 0.5:
            pulse = 0.6

        center = self.width // 2
        max_dist = self.width // 2
        for y in range(self.height):
            for x in range(self.width):
                dx = x - center
                dy = y - center
                dist = math.sqrt(dx * dx + dy * dy)
                intensity = max(0, 1.0 - dist / max_dist) * pulse
                pixels[x, y] = (
                    int(intensity * 255),
                    int(intensity * 40),
                    int(intensity * 60),
                )

    # ── Emoji ─────────────────────────────────────────────

    EMOJI_POOL = [
        "😀", "😍", "🤖", "💀", "🔥", "⚡", "🌈", "🎮",
        "🚀", "💜", "💚", "❤️", "🧡", "💙", "🌟", "✨",
        "🎯", "💡", "🏆", "🍕", "🎵", "💎", "🦊", "🐱",
        "🐶", "🦄", "🐙", "👻", "🎃", "🌙", "☀️", "🍀",
        "🎉", "🎊", "💯", "🤑", "🤩", "😎", "🥳", "💪",
    ]

    def _emoji_to_url(self, emoji):
        """Convert an emoji character to a Twemoji CDN URL."""
        # Convert emoji to hex codepoint(s), strip variant selectors
        codepoints = []
        for ch in emoji:
            cp = ord(ch)
            if cp in (0xFE0F, 0xFE0E, 0x200D):  # skip variant selectors/ZWJ for simple cases
                continue
            if cp >= 0x1F000:
                codepoints.append(f"{cp:x}")
        code = "-".join(codepoints)
        return f"https://raw.githubusercontent.com/twitter/twemoji/master/assets/72x72/{code}.png"

    def render_emoji(self, emoji=None, bg_color=None, brightness=DEFAULT_BRIGHTNESS):
        """Render an emoji on the display using Twemoji images.

        Crops transparent padding from the source image so the glyph
        is truly centered. Renders at ~50x50 on the 64x64 display.
        """
        import random

        if emoji is None:
            emoji = random.choice(self.EMOJI_POOL)

        img = self._new_image(bg_color)

        try:
            url = self._emoji_to_url(emoji)
            response = requests.get(url, timeout=10)
            if response.status_code == 200:
                emoji_img = Image.open(io.BytesIO(response.content)).convert("RGBA")

                # Crop transparent padding so the glyph itself is centered
                bbox = emoji_img.getbbox()
                if bbox:
                    emoji_img = emoji_img.crop(bbox)

                # Resize to ~50px (leaves ~7px margin on each side)
                target_size = 50
                emoji_img = emoji_img.resize((target_size, target_size), Image.LANCZOS)

                # Center on display
                x = (self.width - target_size) // 2
                y = (self.height - target_size) // 2
                img.paste(emoji_img, (x, y), mask=emoji_img.split()[3])
            else:
                logger.warning(f"Twemoji not found for {emoji} ({url})")
        except Exception as e:
            logger.warning(f"Emoji render failed for {emoji}: {e}")

        return self._apply_brightness(img, brightness)
