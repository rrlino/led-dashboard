"""Queue manager with duration/looping and priority support."""

import time
import threading
import logging
from dataclasses import dataclass, field
from typing import Optional, Any

from .config import DEFAULT_DURATION, DEFAULT_INTERVAL

logger = logging.getLogger(__name__)


@dataclass
class QueueItem:
    """A single display item in the queue."""

    item_type: str  # "text", "kpi", "image", "mode", "clear"
    data: dict = field(default_factory=dict)
    duration: float = DEFAULT_DURATION
    added_at: float = field(default_factory=time.time)
    id: int = field(default=0)


class QueueManager:
    """Manages the display queue with timing, looping, and priority.

    The queue supports:
    - Individual items with durations
    - Slideshow (multiple items cycling at intervals)
    - Looping slideshows
    - Priority: new single items interrupt the current slideshow
    """

    def __init__(self):
        self._lock = threading.Lock()
        self._queue: list[QueueItem] = []
        self._current: Optional[QueueItem] = None
        self._current_started: float = 0
        self._slideshow: list[QueueItem] = []
        self._slideshow_interval: float = DEFAULT_INTERVAL
        self._slideshow_loop: bool = False
        self._slideshow_index: int = 0
        self._slideshow_active: bool = False
        self._slideshow_item_started: float = 0
        self._next_id: int = 0
        self._status: dict = {"mode": "idle", "uptime_start": time.time()}

    def _next_item_id(self) -> int:
        self._next_id += 1
        return self._next_id

    def push(self, item_type: str, data: dict, duration: float = DEFAULT_DURATION) -> int:
        """Push a single display item. Interrupts any running slideshow OR any
        currently-displayed long item so the new content is dispatched on the
        next worker tick.
        """
        with self._lock:
            item = QueueItem(
                item_type=item_type,
                data=data,
                duration=duration,
                id=self._next_item_id(),
            )
            self._slideshow_active = False
            self._current = None  # critical: drop "still showing previous" guard
            self._queue.clear()
            self._queue.append(item)
            self._status["mode"] = "single"
            logger.info(f"Queued {item_type} item #{item.id} (duration={duration}s)")
            return item.id

    def make_item(self, item_type: str, data: dict, duration: float = DEFAULT_DURATION) -> QueueItem:
        """Build a QueueItem (id sequencial) sem tocar no estado da fila."""
        with self._lock:
            return QueueItem(item_type=item_type, data=data, duration=duration,
                             id=self._next_item_id())

    def set_slideshow(self, items: list[dict], interval: float = DEFAULT_INTERVAL, loop: bool = True):
        """Set up a slideshow with multiple items.

        Args:
            items: List of item dicts with "type" and item-specific keys.
            interval: Seconds per slide.
            loop: Whether to loop the slideshow.
        """
        with self._lock:
            self._queue.clear()
            self._slideshow = []
            for i, item_data in enumerate(items):
                item_type = item_data.pop("type", "text")
                qi = QueueItem(
                    item_type=item_type,
                    data=item_data,
                    duration=item_data.get("duration", interval),
                    id=self._next_item_id(),
                )
                self._slideshow.append(qi)

            self._slideshow_interval = interval
            self._slideshow_loop = loop
            self._slideshow_index = -1
            self._slideshow_active = True
            self._slideshow_item_started = time.time() - self._slideshow_interval - 0.1
            self._status["mode"] = "slideshow"
            logger.info(f"Slideshow: {len(self._slideshow)} items, interval={interval}s, loop={loop}")

    def pop(self) -> Optional[QueueItem]:
        """Get the next item to display.

        Returns None if nothing needs to change (current item still active).
        """
        with self._lock:
            # Check slideshow mode
            if self._slideshow_active:
                elapsed = time.time() - self._slideshow_item_started
                if self._slideshow_index >= 0 and elapsed < self._slideshow[self._slideshow_index].duration:
                    # Current slide still active — no change needed
                    return None

                # Move to next slide
                self._slideshow_index += 1
                if self._slideshow_index >= len(self._slideshow):
                    if self._slideshow_loop:
                        self._slideshow_index = 0
                    else:
                        self._slideshow_active = False
                        self._status["mode"] = "idle"
                        return None

                self._slideshow_item_started = time.time()
                item = self._slideshow[self._slideshow_index]
                self._current = item
                self._current_started = time.time()
                return item

            # Single item mode
            if self._current:
                elapsed = time.time() - self._current_started
                if elapsed < self._current.duration:
                    return None  # Still showing
                else:
                    self._current = None
                    self._status["mode"] = "idle"

            # Check queue
            if self._queue:
                item = self._queue.pop(0)
                self._current = item
                self._current_started = time.time()
                self._status["mode"] = "single"
                return item

            return None

    def clear(self):
        """Clear everything — queue, slideshow, current item."""
        with self._lock:
            self._queue.clear()
            self._slideshow.clear()
            self._slideshow_active = False
            self._current = None
            self._status["mode"] = "idle"

    def get_status(self) -> dict:
        """Get current queue/display status."""
        with self._lock:
            status = {
                "mode": self._status["mode"],
                "uptime": int(time.time() - self._status["uptime_start"]),
                "queue_length": len(self._queue),
            }

            if self._slideshow_active:
                status["slideshow"] = {
                    "total_items": len(self._slideshow),
                    "current_index": self._slideshow_index,
                    "interval": self._slideshow_interval,
                    "loop": self._slideshow_loop,
                }

            if self._current:
                elapsed = time.time() - self._current_started
                remaining = max(0, self._current.duration - elapsed)
                status["current"] = {
                    "type": self._current.item_type,
                    "duration": self._current.duration,
                    "elapsed": round(elapsed, 1),
                    "remaining": round(remaining, 1),
                }

            return status
