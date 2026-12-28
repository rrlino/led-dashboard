"""Cena privada da casa. Recados entram pelo SSH, fora da API da LAN."""

import calendar
import json
import logging
import os
import random
from pathlib import Path
import tempfile
import time
import unicodedata

from led.renderer import Renderer
from . import grammar, scene

NAME = "Pixel Lounge"
NOTICE = Path("data/guest-notice.json")
NOTICE_SECONDS = 120
PHOTO_MS = 8000
IMAGES = Path(__file__).resolve().parents[2] / "images"
CREST = "heart.png"
ALBUM = ("rocket.png", "sunrise.png", "sprout.png")
logger = logging.getLogger("led.guest")


def shuffled_photos():
    last = None
    while True:
        album = list(ALBUM)
        random.shuffle(album)
        if album[0] == last:
            album[0], album[1] = album[1], album[0]
        yield from album
        last = album[-1]


def home_scene():
    sky = {"mode": "stars", "color": [85, 155, 255], "dim": 50}
    sea = {"mode": "waves", "color": [48, 210, 190], "dim": 45}
    aurora = {"mode": "matrix", "color": [160, 92, 225], "dim": 35}
    return scene.scene({
        "style": {"transition": "fade", "slot_ms": 6000, "trans_ms": 700},
        "slides": [
            {"id": "ceu", "kind": "clock", "bg": sky, "ms": 9000},
            {"id": "casa", "kind": "text", "label": "BEMVINDO", "text": "MUNDO",
             "context": "A VONTADE", "icon": "none", "bg": sea,
             "color": [255, 172, 100]},
            {"id": "sinal", "kind": "text", "label": "HELLO", "text": "PIXELS",
             "context": "", "icon": "none", "bg": aurora,
             "color": [150, 245, 190]},
        ]}, {"max_age_h": 24})


def read_notice(now):
    try:
        data = json.loads(NOTICE.read_text())
        text, until = data["text"], data["until"]
        if isinstance(text, str) and 1 <= len(text) <= 48 and until > now:
            return text, until
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return None


def send(text):
    text = unicodedata.normalize("NFKD", " ".join(text.split()))
    text = "".join(c for c in text if not unicodedata.combining(c)).upper()
    if not text.isascii() or not text.isprintable() or not 1 <= len(text) <= 48:
        raise ValueError("use de 1 a 48 caracteres que o painel consiga mostrar")
    with tempfile.NamedTemporaryFile(mode="w", dir=NOTICE.parent, delete=False) as tmp:
        json.dump({"text": text, "until": time.time() + NOTICE_SECONDS}, tmp)
    os.replace(tmp.name, NOTICE)


def render(engine, now):
    if now < engine._guest_check:
        return
    engine._guest_check = now + 1
    notice = read_notice(now)
    brightness = engine._brightness()
    key = (notice, brightness)
    current = engine._now or {}
    same = key == engine._guest_key
    elapsed_ms = (now - current.get("started_at", now)) * 1000
    if same and elapsed_ms < current.get("duration_ms", 0) and engine.display.is_animating:
        return
    if notice:
        text, until = notice
        engine._show({"kind": "alarm", "line1": "MENSAGEM", "line2": text,
                      "strobe_ms": 0, "latch_ms": int((until - now) * 1000),
                      "duration_ms": int((until - now) * 1000), "brightness": brightness})
    else:
        filename = None
        if same and current.get("kind") == "digest" and elapsed_ms >= current["duration_ms"]:
            filename = CREST
        elif same and current.get("kind") == "image" and current["params"]["file"] == CREST:
            filename = next(engine._guest_photos)
        if filename:
            try:
                frame = Renderer().render_image(IMAGES / filename, brightness)
                if engine.display.push_image(frame, hold=True):
                    engine._now = {"kind": "image", "started_at": time.time(),
                                   "duration_ms": PHOTO_MS,
                                   "params": {"file": filename, "brightness": brightness}}
                    return
            except OSError as exc:
                logger.warning("Imagem indisponível: %s (%s)", filename, exc)
        cfg = grammar.digest_cfg(None, home_scene(), now)
        cfg.update(brightness=brightness, pi_unix_sec=calendar.timegm(time.localtime(now)))
        engine.display.start_digest(cfg)
        duration = sum(slot.get("ms", cfg["slot_ms"]) for slot in cfg["slots"])
        engine._now = {"kind": "digest", "started_at": time.time(),
                       "duration_ms": duration, "params": cfg}
    engine._guest_key = key
    engine._active_scene_name = NAME
