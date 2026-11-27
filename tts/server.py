# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["kokoro-onnx>=0.4,<1", "numpy"]
# ///
"""Local Kokoro text-to-speech for the boardroom. Listens on 127.0.0.1 only.

GET  /health                 -> {"ok": true, "voices": [...]}
POST /speak {text, voice}    -> {"base64": <wav>, "mime": "audio/wav"}   (used by the mod)
GET  /speak?text=&voice=     -> audio/wav                                 (for trying voices)
"""

import base64
import io
import json
import sys
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import numpy as np
from kokoro_onnx import Kokoro

HOST, PORT = "127.0.0.1", 8880
MODELS = Path(__file__).parent / "models"
MAX_CHARS = 1000

kokoro = Kokoro(str(MODELS / "kokoro-v1.0.onnx"), str(MODELS / "voices-v1.0.bin"))
VOICES = sorted(kokoro.get_voices())


def synthesize(text: str, voice: str, speed: float) -> bytes:
    if voice not in VOICES:
        raise ValueError(f"unknown voice {voice!r}")
    # Voice ids start with their accent: b = British English, a = American English.
    lang = "en-gb" if voice.startswith("b") else "en-us"
    samples, rate = kokoro.create(text[:MAX_CHARS], voice=voice, speed=speed, lang=lang)
    pcm = (np.clip(samples, -1, 1) * 32767).astype(np.int16)
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframes(pcm.tobytes())
    return buffer.getvalue()


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, body: bytes, mime: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, value: object) -> None:
        self._send(status, json.dumps(value).encode(), "application/json")

    def do_GET(self) -> None:
        url = urlparse(self.path)
        if url.path == "/health":
            return self._json(200, {"ok": True, "voices": VOICES})
        if url.path == "/speak":
            query = parse_qs(url.query)
            try:
                wav_bytes = synthesize(
                    query.get("text", [""])[0],
                    query.get("voice", ["bm_george"])[0],
                    float(query.get("speed", ["1.0"])[0]),
                )
            except ValueError as err:
                return self._json(400, {"error": str(err)})
            return self._send(200, wav_bytes, "audio/wav")
        self._json(404, {"error": "not found"})

    def do_POST(self) -> None:
        if urlparse(self.path).path != "/speak":
            return self._json(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length) or b"{}")
            wav_bytes = synthesize(str(body["text"]), str(body["voice"]), float(body.get("speed", 1.0)))
        except (KeyError, ValueError) as err:
            return self._json(400, {"error": str(err)})
        self._json(200, {"base64": base64.b64encode(wav_bytes).decode(), "mime": "audio/wav"})

    def log_message(self, fmt: str, *args: object) -> None:
        sys.stderr.write(f"boardroom-tts: {fmt % args}\n")


if __name__ == "__main__":
    print(f"boardroom-tts: listening on http://{HOST}:{PORT} with {len(VOICES)} voices", file=sys.stderr, flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
