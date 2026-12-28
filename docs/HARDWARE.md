# Hardware and installation

## Reference setup

| Part | Target |
| --- | --- |
| Display | One RGB HUB75 matrix, 64 × 64, 1/32 scan, generic panel type |
| Controller | Pimoroni Interstate 75 W, RP2040 / Pico W Aboard |
| Host | Raspberry Pi 5 running Linux, with a USB data cable to the controller |
| Software | Pimoroni MicroPython with the `interstate75` module, Python 3.11+, mpremote 1.28.0 and Node.js 22 or 24 |

A matching connector alone does not guarantee the correct scan pattern or driver. The pinout, dimensions and drawing code target this configuration. RP2350, ESP32 and directly wired GPIO panels have not been tested here.

## Before you connect

1. Identify your board and matrix, including the input connector and scan pattern. Follow [Pimoroni's hardware guide](https://learn.pimoroni.com/article/getting-started-with-interstate-75). Disconnect power before changing connections. Match the panel's polarity and power requirements. Do not assume that a computer's USB port can supply the panel at full brightness.
2. Back up files on the controller. Get the matching Pimoroni MicroPython UF2 from the [official Interstate 75 releases](https://github.com/pimoroni/interstate75/releases). For the RP2040 W board, look for `i75w_rp2040`. Avoid `with-filesystem` unless you intend to replace the board's filesystem.
3. Follow the manufacturer's bootloader instructions and copy the matching UF2 to the mounted board. Wait for it to reboot. Close any serial monitor or Thonny session before starting the dashboard.
4. Use modest brightness while testing. Software brightness limits do not replace an adequate power supply. Some animations and alerts flash.

## Install on the host

On Raspberry Pi OS, install Git, Python with venv support and DejaVu fonts. Install a supported Node.js version with npm. Verify the versions with `python3 --version` and `node --version`.

```bash
git clone https://github.com/rrlino/led-dashboard.git
cd led-dashboard
./run.sh
```

This starts the simulator. Stop it with Ctrl+C before running in USB mode. If you prefer to install manually, use the following commands in the project directory.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm ci --prefix frontend
npm run build --prefix frontend
.venv/bin/python -m server --mock
```

With the simulator stopped, find your board and check its firmware. Replace the sample port with the path for the board you own.

```bash
.venv/bin/python -m mpremote connect list
.venv/bin/python -m mpremote connect /dev/ttyACM0 exec "import interstate75"
./run.sh --device /dev/ttyACM0
```

The dashboard soft-resets the board on initialization and writes `animator.py`. Effects can also write `image.raw`, `overlay.raw` and `explode.px`. Run only one controller process for each board. Keep the host running while the panel is in use.

Open [the dashboard](http://127.0.0.1:7575). Verify that `/healthz` reports `usb`. This identifies the selected mode only. Also check `/api/v1/status` for display errors and confirm the clock is visible on the actual matrix.

## Remote access

Keep port 7575 on loopback. The control API has no built-in user accounts. Use an SSH tunnel from your computer, replacing the username and hostname.

```bash
ssh -N -L 7575:127.0.0.1:7575 pi@my-pi.local
```

Visit [127.0.0.1:7575](http://127.0.0.1:7575) on that computer. Keep the tunnel open. If that local port is busy, change the first 7575 and set `LED_URL` for scripts.

## Optional Linux user service

First run the USB command successfully, then stop it. The [example unit](../deploy/led-dashboard.service) assumes a checkout at `~/led-dashboard`. Set `--device` to your actual port, ideally a stable `/dev/serial/by-id/` path. Run the following commands as the account that owns the checkout and can access the serial port.

```bash
mkdir -p ~/.config/systemd/user
cp deploy/led-dashboard.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now led-dashboard
journalctl --user -u led-dashboard -f
```

A user service normally needs an active user session. To remove it from startup and stop it, run `systemctl --user disable --now led-dashboard`.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Browser shows the simulator | Stop it, then restart with `--device`. |
| No serial port | Use a USB cable that carries data. Check the OS device list and serial permissions. |
| Device busy | Close Thonny, mpremote and any other dashboard instance. |
| Cannot import `interstate75` | Verify the board variant and Pimoroni firmware. |
| Panel resets on bright images | Power off. Check the supply, wiring and panel rating against the manufacturer guide before continuing. |
| Page says the frontend is missing | Run `npm ci --prefix frontend` and `npm run build --prefix frontend` from the project root. |
| Clock shows the wrong time | Verify the host's timezone and system clock. |
| Images work but the browser preview differs | The browser simulates major scene types and uses snapshots for some hardware effects. Verify the physical output. |
