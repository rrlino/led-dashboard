"""LED Matrix hardware layer — render frames and push to the panel.

Public surface used by `server`:

    from led import Display, MockDisplay, Renderer, QueueManager, PICO_TEXT_FX
    from led.config import MATRIX_WIDTH, ANIMATION_MODES, …

No HTTP, no Flask. Just hardware + rendering.
"""

from .config import (
    HOST,
    PORT,
    MATRIX_WIDTH,
    MATRIX_HEIGHT,
    MIN_BRIGHTNESS,
    MAX_BRIGHTNESS,
    DEFAULT_BRIGHTNESS,
    DEFAULT_TEXT_COLOR,
    DEFAULT_BG_COLOR,
    COLOR_PRESETS,
    ANIMATION_MODES,
    TEXT_EFFECTS,
    DEFAULT_DURATION,
    DEFAULT_INTERVAL,
    DEFAULT_SCROLL_SPEED,
    MPREMOTE_CMD,
    IMAGE_RAW_FILE,
)
from .renderer import Renderer
from .display import Display, MockDisplay, PICO_TEXT_FX
from .queue_manager import QueueManager

__all__ = [
    # config
    "HOST",
    "PORT",
    "MATRIX_WIDTH",
    "MATRIX_HEIGHT",
    "MIN_BRIGHTNESS",
    "MAX_BRIGHTNESS",
    "DEFAULT_BRIGHTNESS",
    "DEFAULT_TEXT_COLOR",
    "DEFAULT_BG_COLOR",
    "COLOR_PRESETS",
    "ANIMATION_MODES",
    "TEXT_EFFECTS",
    "DEFAULT_DURATION",
    "DEFAULT_INTERVAL",
    "DEFAULT_SCROLL_SPEED",
    "MPREMOTE_CMD",
    "IMAGE_RAW_FILE",
    # hardware
    "Display",
    "MockDisplay",
    "Renderer",
    "QueueManager",
    "PICO_TEXT_FX",
]
