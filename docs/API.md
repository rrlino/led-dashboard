# HTTP recipes

Start the simulator with `./run.sh`. From another terminal set the base address.

```bash
LED=http://127.0.0.1:7575
curl -fsS "$LED/healthz"
curl -fsS "$LED/api/v1/now"
```

The `/api/v1` JSON responses wrap the result in `{"ok":true,"data":...}`. A successful POST acknowledges the request. The display worker renders it asynchronously. Inspect `/api/v1/now` and `/api/v1/status` for the active screen and device errors.

## Put a message on screen

```bash
curl -fsS "$LED/api/v1/text" -H 'Content-Type: application/json' \
  -d '{"text":"HELLO","color":[72,230,155],"duration":8}'
```

Duration is in seconds. A manual display takes priority over the rotation for that interval. Keep text short on a 64-pixel screen.

## Monitor a build

The starter scene already contains `builds`. A metric only shows up if a slide names it and the data is recent. Change the number and send the event again.

```bash
curl -fsS "$LED/api/v1/event" -H 'Content-Type: application/json' \
  -d '{"type":"kpi","source":"cli","payload":{"metric":"builds","unit":"count","value":42}}'
```

To add a new metric, first send a value. In `Estúdio` add that metric to the rotation and click `Aplicar no painel`. Use a short lowercase identifier with letters, numbers or underscores. Units are `count`, `pct` (0–100 for a percentage) or `currency` (BRL centavos). The starter scene expires metrics after six hours. The reserved source `poller` has a ten-minute cap.

## Try a scene for 30 seconds

```bash
curl -fsS "$LED/api/v1/scene/show" -H 'Content-Type: application/json' \
  --data-binary @examples/desk.json
```

Modify a copy of [desk.json](../examples/desk.json). Choose `clock`, `text`, `metric` or `today` for each slide. Set `slot_ms` for the time per slide, `trans_ms` for the transition, or `ms` on an individual slide. Up to eight slides fit in one scene. A POST to `/api/v1/digest/config` replaces the default rotation. Use `/api/v1/scene/show` to test without saving.

## Open and close a warning

```bash
curl -fsS "$LED/api/v1/event" -H 'Content-Type: application/json' \
  -d '{"type":"alert","source":"cli","payload":{"system":"LAB","severity":"warn","headline":"Check fan","ref":"demo:fan"}}'
curl -fsS "$LED/api/v1/incidents/resolve" -H 'Content-Type: application/json' \
  -d '{"ref":"demo:fan"}'
```

Use a stable `ref` for the same incident. Acknowledge it with `/api/v1/incidents/ack` to stop reminders while keeping it open. Critical alerts can interrupt the current screen and flash. Use `warn` for ordinary tests.

## Watch a process

A producer that posts a heartbeat declares its expected interval in seconds. Only set `interval_s` if you intend to keep sending updates. After the longer of three intervals or the interval plus two minutes, the dashboard marks the producer silent. The next heartbeat clears that condition.

```bash
curl -fsS "$LED/api/v1/heartbeat" -H 'Content-Type: application/json' \
  -d '{"source":"workshop","interval_s":60}'
```

## Other entry points

| Route | Purpose |
| --- | --- |
| `GET /api/v1/ops` | Live scene, recent metrics, queue and incidents |
| `GET /api/v1/images` | Available gallery filenames |
| `POST /api/v1/image` | Send a gallery file, e.g. `{"file":"rocket.png","duration":8}` |
| `POST /api/v1/qr` | Render a short text string as a QR code |
| `POST /api/v1/queue` | Schedule a slideshow of text, images, metrics or effects |
| `GET /api/v1/history` | Inspect recent events |
| `POST /api/v1/hooks/generic` | Accept a locally forwarded monitor event |
| `GET /api/v1/openapi.json` | Core API schema. The scene and event endpoints are also documented here. |

[Interactive docs](http://127.0.0.1:7575/docs) load Swagger UI from a CDN. If you are offline, read the JSON schema or run the local examples.

## Local data and privacy

- The app stores event history and scene settings in `data/simulator/` or `data/panel/`. Uploaded gallery files live in `images/`. Keep private messages, personal images, QR payloads and logs out of public issues.
- The dashboard has no global authentication. Keep it on loopback. The optional `LED_HOOK_TOKEN` applies only to the hooks routes via `Authorization: Bearer …`. It does not protect the rest of the API.
- `LED_GUEST=1 ./run.sh` switches to a visitor screen. Run `echo "Dinner is ready" | .venv/bin/python -m server.guest_notice` from the same folder to show a temporary message. The visitor mode restricts the normal UI while still accepting events. It is a display preference, not an authentication layer.
- Avoid real secrets in examples. Use the [SSH tunnel](HARDWARE.md#remote-access) when testing from another machine.
