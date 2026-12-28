"""LED Dashboard configuration."""

# Server
HOST = "127.0.0.1"
PORT = 7575

# Display — Interstate 75W with 64x64 LED matrix
MATRIX_WIDTH = 64
MATRIX_HEIGHT = 64

# Brightness limits (0-255)
MIN_BRIGHTNESS = 1
MAX_BRIGHTNESS = 255
DEFAULT_BRIGHTNESS = 70

# Over-current protection: cap por canal em TODA imagem estática enviada ao
# painel (push_image/push_raw_bytes). QR codes e imagens com muito branco
# puro (255,255,255) derrubam o Pico do USB e, com fonte marginal, o próprio
# Pi (incidente 2026-10-12: QR → over-current → reboot do Pi). 120 mantém
# legibilidade com folga de corrente.
PANEL_MAX_PIXEL = 120

# Orçamento de corrente do quadro INTEIRO (Σ R+G+B): o mesmo de um quadro
# todo a 120 — a envelope comprovada. O QR (led/qr.py) calcula o branco
# dentro dele, então pode passar de 120 por pixel quando há poucos pixels
# acesos sem nunca exceder a corrente total.
PANEL_CURRENT_BUDGET_UNITS = 3 * 64 * 64 * PANEL_MAX_PIXEL
QR_WHITE_MAX = 200

# Default colors (RGB)
DEFAULT_TEXT_COLOR = [255, 255, 255]
DEFAULT_BG_COLOR = [0, 0, 0]

# KPI card color presets
COLOR_PRESETS = {
    "green": {"text": [0, 255, 70], "bg": [2, 15, 5], "accent": [0, 180, 50]},
    "red": {"text": [255, 40, 40], "bg": [15, 2, 2], "accent": [180, 20, 20]},
    "purple": {"text": [180, 70, 255], "bg": [8, 2, 15], "accent": [130, 40, 200]},
    "blue": {"text": [50, 150, 255], "bg": [2, 5, 20], "accent": [30, 100, 200]},
    "orange": {"text": [255, 150, 30], "bg": [15, 8, 2], "accent": [200, 110, 20]},
}

# Animation modes
ANIMATION_MODES = ["rainbow", "sparkle", "fire", "diagonal_stripes", "solid", "heartbeat", "matrix"]

# Text effects
TEXT_EFFECTS = ["typewriter", "flash", "rain", "wave", "bounce", "glitch", "zoom", "explode", "scanner", "matrix", "word_by_word"]

# Queue defaults
DEFAULT_DURATION = 30  # seconds
DEFAULT_INTERVAL = 10  # seconds between queue items
DEFAULT_SCROLL_SPEED = 2  # pixels per frame

# mpremote
MPREMOTE_CMD = "mpremote"
IMAGE_RAW_FILE = "image.raw"

# Wrapper de apresentação (presentation defaults)
WRAPPER = {
    "collect_ms": 5000,        # janela de coalescing antes do 1º dispatch (lote de poller)
    "merge_ms": 45000,         # merge de eventos do mesmo type na pending (gotejamento)
    "rate_max": 4,             # budget: máx. anúncios...
    "rate_window_s": 600,      # ...por janela rolante de 10min
    "min_gap_s": 30,           # gap mínimo entre inícios de anúncio
    "pending_max": 3,          # pending FIFO; overflow colapsa no ticker + badge
    "night": (22, 8),          # janela noturna localtime: digest b35, P1→pending, P0 sem strobe
    "b_day": 100,              # brilho base dia — = visual de sempre (digest/alarme ignoravam b_pct até v3)
    "b_night": 35,             # brilho base noite
    "b_night_alert": 45,       # brilho P0 à noite
    "echo_min": [2, 5, 15],    # eco de alerta crítico não-ackado (máx 3, decay)
    "ticker_max": 60,          # chars do ticker do digest
    "goal_minor": None,        # meta do dia (R$ centavos); None = sem barra de meta
    "morning_hour": 8,         # hora do digest matinal (VOLTAMOS/HOJE)
    "pin_default_s": 30,       # duração default de PIN legado
}
