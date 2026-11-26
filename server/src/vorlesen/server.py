"""HTTP server on 127.0.0.1 that the VS Code extension talks to."""

import argparse
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from vorlesen.engine import Engine

PORT = 8791
MODEL = "mlx-community/Voxtral-4B-TTS-2603-mlx-6bit"
VOICE = "de_female"
MAX_BODY = 200_000
SPEEDS = (0.5, 1.5)  # faster than 1.5 would outrun speech generation


def load_voxtral():
    import numpy as np
    from mlx_audio.tts.utils import load_model

    model = load_model(MODEL)

    def synth(text):
        for result in model.generate(text=text, voice=VOICE, stream=True, streaming_interval=1.0):
            yield np.asarray(result.audio, dtype=np.float32)

    return synth, model.sample_rate


class Speaker:
    def __init__(self, rate: int):
        import sounddevice

        self._stream = sounddevice.OutputStream(samplerate=rate, channels=1, dtype="float32")
        self._stream.start()

    def write(self, block):
        self._stream.write(block.reshape(-1, 1))

    def close(self):
        self._stream.stop()
        self._stream.close()


def make_server(engine: Engine, port: int = PORT) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def _reply(self, code: int, body: dict):
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _allowed(self) -> bool:
            # Websites open in a browser can reach 127.0.0.1. The custom header forces a CORS preflight
            # (never answered here); the Host check blocks DNS rebinding.
            host = self.headers.get("Host", "").rsplit(":", 1)[0]
            if self.headers.get("X-Vorlesen") == "1" and host in ("127.0.0.1", "localhost"):
                return True
            self._reply(403, {"error": "forbidden"})
            return False

        def do_GET(self):
            if not self._allowed():
                return
            if self.path == "/status":
                self._reply(200, engine.status())
            else:
                self._reply(404, {"error": "not found"})

        def do_POST(self):
            if not self._allowed():
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 <= length <= MAX_BODY:
                    return self._reply(413, {"error": "too large"})
                body = self.rfile.read(length)
                if self.path == "/stop":
                    engine.stop()
                    self._reply(200, {"ok": True})
                elif self.path in ("/skip", "/pause", "/resume"):
                    getattr(engine, self.path[1:])()
                    self._reply(200, {"ok": True})
                elif self.path == "/speak":
                    request = json.loads(body)
                    text, speed = request["text"], request.get("speed", 1.0)
                    if not isinstance(text, str) or not isinstance(speed, (int, float)):
                        raise TypeError
                    if not SPEEDS[0] <= speed <= SPEEDS[1]:  # also rejects NaN
                        raise ValueError
                    self._reply(200, {"ok": engine.speak(text, float(speed))})
                else:
                    self._reply(404, {"error": "not found"})
            except (ValueError, KeyError, TypeError):
                self._reply(400, {"error": "bad request"})

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def exit_when_idle(server, engine: Engine, seconds: float):
    """Quitting is the simplest way to give all model memory back; the extension restarts us."""
    while True:
        time.sleep(5)
        if engine.status()["state"] in ("idle", "paused") and time.monotonic() - engine.last_active > seconds:
            server.shutdown()
            return


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--idle-minutes", type=float, default=10)
    args = parser.parse_args()

    engine = Engine(load_voxtral, Speaker)
    try:
        server = make_server(engine, args.port)
    except OSError as error:
        raise SystemExit(f"Port {args.port} not available: {error}") from error
    threading.Thread(target=exit_when_idle, args=(server, engine, args.idle_minutes * 60), daemon=True).start()
    print(f"listening on 127.0.0.1:{args.port}", flush=True)
    server.serve_forever()
    engine.stop()
