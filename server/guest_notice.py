"""Envia ao painel um recado pessoal lido de stdin."""

import sys
from .wrapper.guest import send

if __name__ == "__main__":
    try:
        send(sys.stdin.readline())
    except ValueError as exc:
        raise SystemExit(str(exc))
