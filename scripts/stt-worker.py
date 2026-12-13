#!/usr/bin/env python3
"""Local dictation worker: faster-whisper over a stdin/stdout pipe.

Started on demand by src/server/local-stt.ts and kept warm. Protocol, per request:
  stdin : one JSON line {"id": str, "language": str|null, "prompt": str|null, "bytes": int}\n
          followed by exactly `bytes` bytes of 16 kHz mono signed 16-bit PCM
  stdout: one JSON line {"id": str, "text": str} or {"id": str, "error": str}
The first stdout line is {"ready": true, "device": ...} once the model is loaded.
Model and device follow the Clips AI setup: "small", int8, GPU with CPU fallback.
"""
import json
import os
import sys

import numpy as np
from faster_whisper import WhisperModel

MODEL = os.environ.get("LH_STT_MODEL", "small")


def load():
    try:
        return WhisperModel(MODEL, device="cuda", compute_type="int8"), "cuda"
    except Exception:
        return WhisperModel(MODEL, device="cpu", compute_type="int8"), "cpu"


def transcribe(model, pcm: bytes, language, prompt=None):
    audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
    segments, _ = model.transcribe(
        audio,
        language=language,
        beam_size=5,
        vad_filter=True,
        condition_on_previous_text=False,
        initial_prompt=prompt or None,
    )
    return " ".join(s.text.strip() for s in segments).strip()


def main():
    model, device = load()
    out = sys.stdout
    out.write(json.dumps({"ready": True, "device": device}) + "\n")
    out.flush()
    stdin = sys.stdin.buffer
    while True:
        line = stdin.readline()
        if not line:
            return
        req = json.loads(line)
        pcm = stdin.read(req["bytes"])
        try:
            try:
                text = transcribe(model, pcm, req.get("language"), req.get("prompt"))
            except Exception as exc:
                # CUDA out of memory (shared GPU): reload on CPU once and retry.
                if device == "cuda" and ("out of memory" in str(exc).lower() or "cuda" in str(exc).lower()):
                    model, device = WhisperModel(MODEL, device="cpu", compute_type="int8"), "cpu"
                    text = transcribe(model, pcm, req.get("language"), req.get("prompt"))
                else:
                    raise
            out.write(json.dumps({"id": req["id"], "text": text}) + "\n")
        except Exception as exc:
            out.write(json.dumps({"id": req["id"], "error": str(exc)[:300]}) + "\n")
        out.flush()


if __name__ == "__main__":
    main()
