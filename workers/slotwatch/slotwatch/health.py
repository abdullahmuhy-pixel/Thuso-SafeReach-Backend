"""GET /health -> 200 when a check succeeded recently, 503 otherwise. Point Uptime Kuma at it."""
from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def start_health_server(engine, port: int) -> ThreadingHTTPServer:
    class H(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            if self.path.rstrip("/") not in ("/health", ""):
                self.send_response(404)
                self.end_headers()
                return
            data = engine.health()
            body = json.dumps(data, indent=2).encode()
            self.send_response(200 if data["healthy"] else 503)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):  # silence access log
            pass

    srv = ThreadingHTTPServer(("0.0.0.0", port), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv
