"""Small HTTP client. Run 'python examples/panel.py --help'."""
import argparse
import json
import os
from pathlib import Path
import shutil
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

BASE = os.getenv("LED_URL", "http://127.0.0.1:7575").rstrip("/")


def post(route, body):
    req = Request(BASE + "/api/v1/" + route, data=json.dumps(body).encode(),
                  headers={"Content-Type": "application/json"})
    try:
        with urlopen(req, timeout=8) as res:
            response = json.load(res)
    except HTTPError as exc:
        raise SystemExit(f"HTTP {exc.code} {exc.read().decode()}") from exc
    except URLError as exc:
        raise SystemExit(f"Cannot reach {BASE}. Start the dashboard first. {exc.reason}") from exc
    if not response.get("ok"):
        raise SystemExit(response)
    return response["data"]


def event(kind, **payload):
    return post("event", {"type": kind, "source": "cli", "payload": payload})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="cmd", required=True)
    text = commands.add_parser("text", help="Display a short message for 8 seconds")
    text.add_argument("message")
    scene = commands.add_parser("scene", help="Show a scene temporarily, or save with --save")
    scene.add_argument("file", type=Path, nargs="?", default=Path(__file__).with_name("desk.json"))
    scene.add_argument("--save", action="store_true", help="Replace the default rotation")
    builds = commands.add_parser("builds", help="Update the build counter in desk.json")
    builds.add_argument("count", type=int)
    commands.add_parser("disk", help="Show disk usage of the machine running this script")
    commands.add_parser("alert", help="Open a sample warning")
    commands.add_parser("resolve", help="Close the sample warning")
    commands.add_parser("art", help="Send a sample image from the gallery")
    args = parser.parse_args()
    if args.cmd == "text":
        return post("text", {"text": args.message, "color": [80, 220, 180], "duration": 8})
    if args.cmd == "scene":
        config = json.loads(args.file.read_text())
        if args.save:
            return post("digest/config", config)
        return post("scene/show", {**config, "seconds": 30})
    if args.cmd == "builds":
        return event("kpi", metric="builds", value=args.count, unit="count")
    if args.cmd == "disk":
        disk = shutil.disk_usage(".")
        return event("kpi", metric="disk", value=round(100 * disk.used / disk.total), unit="pct")
    if args.cmd in ("alert", "resolve"):
        return event("alert", severity="warn", system="LAB", headline="Check fan",
                     ref="demo:fan", resolved=args.cmd == "resolve")
    if args.cmd == "art":
        return post("image", {"file": "rocket.png", "duration": 8})


if __name__ == "__main__":
    print(json.dumps(main(), indent=2))
