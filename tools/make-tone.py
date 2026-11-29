"""Writes the soft 'your turn' chime: two short sine notes with gentle fades. Standard library only."""
import math
import struct
import sys
import wave

RATE = 44_100
NOTES = [(660.0, 0.07), (880.0, 0.09)]  # E5 then A5
VOLUME = 0.18


def note(freq: float, seconds: float) -> list[float]:
    n = int(RATE * seconds)
    fade = int(RATE * 0.015)
    out = []
    for i in range(n):
        envelope = min(1.0, i / fade, (n - i) / fade)
        out.append(VOLUME * envelope * math.sin(2 * math.pi * freq * i / RATE))
    return out


samples = [s for freq, secs in NOTES for s in note(freq, secs)]
path = sys.argv[1] if len(sys.argv) > 1 else "plugins/boardroom-voice/sounds/listen.wav"
with wave.open(path, "wb") as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(RATE)
    w.writeframes(b"".join(struct.pack("<h", int(s * 32767)) for s in samples))
print(f"wrote {path}")
