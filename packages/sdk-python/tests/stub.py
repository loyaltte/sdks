"""A local HTTP stub: scripted responses, every request recorded."""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Dict, List, Optional, Tuple

Reply = Tuple[int, Any, Dict[str, str]]


class Stub:
    def __init__(self) -> None:
        self.requests: List[Dict[str, Any]] = []
        self.script: List[Any] = []  # Reply, or "drop" to close the socket without answering
        self.default: Reply = (200, {}, {})
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def _handle(self) -> None:
                n = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(n) if n else b""
                stub.requests.append(
                    {"method": self.command, "path": self.path, "headers": dict(self.headers), "body": json.loads(raw) if raw else None}
                )
                item = stub.script.pop(0) if stub.script else stub.default
                if item == "drop":
                    self.connection.close()
                    return
                status, body, headers = item
                data = body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                for k, v in headers.items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = _handle

            def log_message(self, *a: Any) -> None:
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        self.thread = threading.Thread(target=lambda: self.server.serve_forever(poll_interval=0.01), daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()

    def last(self) -> Optional[Dict[str, Any]]:
        return self.requests[-1] if self.requests else None
