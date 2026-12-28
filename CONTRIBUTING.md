# Contributing

Try changes in the simulator first. Include the board model, firmware version, host OS and a minimal example for hardware issues. Remove personal data and addresses from screenshots and logs.

```bash
./run.sh
```

After the first setup, stop the server with Ctrl+C. Run the checks from the project root.

```bash
.venv/bin/python -m pip install pytest
.venv/bin/python -m pytest -q tests
.venv/bin/python -m compileall -q led server examples
npm run build --prefix frontend
```

For live web changes, start `.venv/bin/python -m server --mock` and run `npm run dev --prefix frontend` in another terminal. The development server proxies local API calls to port 7575.

Keep the browser mirror in `frontend/src/mirror` in sync with drawing changes in `led/animator.py`. Test with synthetic events and images you created or have permission to share. Add a regression test for fixes where possible.

Please report security issues privately through GitHub's private vulnerability reporting feature if available. Do not post credentials or private logs in an issue.

## Online playground

The GitHub Pages site in `frontend/playground` imports the TypeScript renderer directly. It must work without a server API. Use `npm run build:pages --prefix frontend`, then `python3 -m http.server 8080 --bind 127.0.0.1 -d frontend/dist-pages` and open [the preview](http://127.0.0.1:8080/). Check both languages, touch drawing, image import and PNG download. The Pages workflow publishes only `frontend/dist-pages`.
