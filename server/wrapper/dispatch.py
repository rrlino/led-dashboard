"""Dispatch — beat → Display.start_* (spec §4.5).

O engine NUNCA anima Pi-side: cada beat é um start_* Pico-native (config 1x +
pump) ou um push estático único. O engine dorme `duration_ms` e parte para o
próximo beat — é ele quem dono do dwell.
"""


def dispatch(display, beat):
    kind = beat["kind"]
    if kind == "kpi_clock":
        display.start_kpi_clock(
            label=beat["label"], value=beat["value"], amount=beat["amount"],
            color=beat["rgb"], bar_pct=beat.get("bar_pct"),
            brightness=beat["brightness"],
        )
    elif kind == "text_fx":
        display.start_text_fx(
            effect=beat["effect"], text=beat["text"],
            color=beat["rgb"], brightness=beat["brightness"],
        )
    elif kind == "mode":
        display.start_animation(
            beat["mode"], speed=beat.get("speed", 0.05), brightness=beat["brightness"],
        )
    elif kind == "announcement":      # Phase 2 (caps)
        display.start_announcement(beat["cfg"])
    elif kind == "alarm":             # Phase 2 (caps)
        display.start_alarm(
            line1=beat["line1"], line2=beat["line2"],
            strobe_ms=beat["strobe_ms"], latch_ms=beat["latch_ms"],
            brightness=beat.get("brightness", 70),
        )
    elif kind == "blackout":
        display.stop_animation()
        display.clear()
    else:
        raise ValueError(f"unknown beat kind: {kind}")
