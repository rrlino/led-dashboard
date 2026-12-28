"""STAGE-CURATOR — wrapper de apresentação do painel LED.

Pacote dentro do Flask que substitui display_worker/QueueManager como dono
único do OutputSlot. Callers mandam fatos estruturados (POST /api/v1/event);
o formatter converte em átomos, o engine decide quando e como mostrar.

See docs/API.md for examples.
"""

from .contract import Event, ContractError, validate  # noqa: F401
from .store import WrapperStore  # noqa: F401
from .engine import Engine  # noqa: F401
