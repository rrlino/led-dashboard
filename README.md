# LED Dashboard

**[Launch the online simulator](https://rrlino.github.io/led-dashboard/)** · [Gallery](https://rrlino.github.io/led-dashboard/#gallery) · [Português](docs/README.pt-BR.md) · [Hardware](docs/HARDWARE.md) · [HTTP recipes](docs/API.md) · [Contributing](CONTRIBUTING.md)

Turn a **64 × 64 HUB75 panel** into a desk clock, a build monitor, a pixel art gallery or an alert display. Arrange screens in a browser, then feed them data from your own scripts. The simulator works without a panel or a cloud account.

![Scene editor showing a live pixel clock, a four-screen rotation and visual presets](docs/studio.png)

## Play in the browser

Open the [LED Playground](https://rrlino.github.io/led-dashboard/). Choose an animated scene, type a message, draw a sprite or load an image. The simulator processes files locally in the browser. Download the current frame as a 64 × 64 PNG to use in the dashboard gallery. The online version never contacts a physical panel. The USB driver, schedules and HTTP API run in the local app.

Select **Share → Copy link** to send the active scene. Try [a shared orbit](https://rrlino.github.io/led-dashboard/#v1.89.5.0.scenes.orbit). Anyone with the link can open it, make changes and share a new copy. Animations restart on the viewer’s device. The link stores the scene after `#` and includes only the visible 64 × 64 pixels for images. If a chat app cuts off a long image link, send the PNG instead.

## Community gallery

[Browse the gallery](https://rrlino.github.io/led-dashboard/#gallery) and choose **Use scene** to open a copy in a new tab. No account is needed to explore, edit or download. The original stays unchanged.

To contribute, select **Share → Submit to gallery**, name your scene and confirm you can share it under MIT. **Continue to GitHub** prepares a public issue. Review it and submit it with your GitHub account. For a large image, copy the provided description into the issue body. Your scene and GitHub username are public when you submit the issue. Reviewed scenes appear in the gallery with credit. See [moderation](CONTRIBUTING.md#gallery-review) for details.

## Run the full dashboard without hardware

Use Python 3.11 or newer, Node.js 22 or 24, npm and Git. On macOS or Linux, run these commands in a terminal.

```bash
git clone https://github.com/rrlino/led-dashboard.git
cd led-dashboard
./run.sh
```

Open **[127.0.0.1:7575](http://127.0.0.1:7575)**. The first run creates a Python virtual environment and builds the web app. The UI is in Brazilian Portuguese. `Agora` shows the live simulation, `Estúdio` edits the rotation, and `Desenho` opens the pixel editor. Press **2** for the studio and **1** to return.

In another terminal, from the same directory, try these three commands.

```bash
python3 examples/panel.py builds 42
python3 examples/panel.py disk
python3 examples/panel.py scene
```

The [starter scene](examples/desk.json) cycles through a clock, a greeting, a build counter and the disk usage of the computer running the example. Metrics appear only after receiving data. Edit the JSON and rerun `scene` to preview your changes for 30 seconds. Add `--save` to make the scene the default.

| Try this | Command |
| --- | --- |
| Show a message for eight seconds | `python3 examples/panel.py text "HELLO"` |
| Send a pixel rocket | `python3 examples/panel.py art` |
| Open a sample warning | `python3 examples/panel.py alert` |
| Close that warning | `python3 examples/panel.py resolve` |
| Draw the four starter sprites again | `.venv/bin/python examples/pixel_art.py` |

![Rocket](images/rocket.png) ![Sprout](images/sprout.png) ![Sunrise](images/sunrise.png) ![Heart](images/heart.png)

## Connect a real panel

The hardware target is **one 64 × 64 RGB HUB75 matrix with 1/32 scan and a Pimoroni Interstate 75 W (RP2040)**. A Raspberry Pi 5 running Linux is the reference host. The host runs Python, serves the UI and keeps a USB serial connection to the board. The board runs the MicroPython renderer. Other controller boards, scan patterns, chained panels and RP2350 variants are unverified.

Read the [hardware guide](docs/HARDWARE.md) first. **Back up your board** before running in USB mode. The app resets the board and writes files including `animator.py`. Stop the simulator with Ctrl+C, then use the path for your own device.

```bash
.venv/bin/python -m mpremote connect list
./run.sh --device /dev/ttyACM0
```

The simulator and USB mode keep separate event logs and scenes. The simulator previews the main clock, scenes and announcements in the browser. It cannot reproduce USB latency, electrical behavior or every device-only effect.

## Make it yours

- **Desk display** · Set transitions, colors, animated backgrounds and schedules in `Estúdio`. Save separate scenes for work and evenings.
- **Home lab** · Feed build counts, CPU load or other measurements through the [HTTP API](docs/API.md). Send a heartbeat to flag a stopped producer.
- **Workshop** · Draw pixel art, upload your own images, generate a QR code or queue a slideshow.
- **Integrations** · Send structured alerts and resolve them by reference. Optional commerce events support Brazilian reais and use integer centavos.

The server listens on loopback. Anyone who can reach the API can control the display and read its history. Keep it local. Use [SSH forwarding](docs/HARDWARE.md#remote-access) to reach a Pi. Some effects and critical alerts flash. Avoid those modes where flashing light is unsuitable.

## Project map

| Path | Role |
| --- | --- |
| [led/animator.py](led/animator.py) | MicroPython drawing and animation on the board |
| [led/display.py](led/display.py) | USB transport and simulated display |
| [server/wrapper](server/wrapper) | Event validation, queueing, priority and schedules |
| [frontend/src](frontend/src) | React studio and browser renderer |
| [examples](examples) | Standalone scripts and editable scenes |

## License and credits

[MIT](LICENSE). The browser mirror includes an adaptation of Pimoroni’s font6 and text routines from [pimoroni-pico](https://github.com/pimoroni/pimoroni-pico), under the [Pimoroni MIT license](docs/PIMORONI-LICENSE.txt). Inter, Space Grotesk and JetBrains Mono are installed through Fontsource under the SIL Open Font License. The optional emoji feature downloads [Twemoji](https://github.com/twitter/twemoji) graphics by Twitter and contributors, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The gallery samples are generated by [pixel_art.py](examples/pixel_art.py).
