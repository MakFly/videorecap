"""Transcribe one audio or video file with faster-whisper, on the GPU when CTranslate2 sees one.

Usage: python -m videorecap.worker.transcribe <media> <out.txt> <model|auto> [language] [hint]
       python -m videorecap.worker.transcribe --probe
Prints JSON lines on stdout: start, progress, done. Writes "[mm:ss] text" lines to
<out.txt>.part, then renames it. Exit 3 when no speech was found.
VIDEORECAP_WHISPER_DEVICE=cpu forces the CPU. The hint (expected proper nouns) is
Whisper's initial prompt.
"""

import json
import os
import subprocess
import sys


def emit(**event):
    print(json.dumps(event), flush=True)


def pick_device():
    if os.environ.get("VIDEORECAP_WHISPER_DEVICE") == "cpu":
        return "cpu"
    import ctranslate2

    return "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"


def main():
    if sys.argv[1:] == ["--probe"]:
        emit(event="probe", device=pick_device())
        return 0

    src, out, model = sys.argv[1], sys.argv[2], sys.argv[3]
    language = (sys.argv[4] if len(sys.argv) > 4 else "") or None
    hint = (sys.argv[5] if len(sys.argv) > 5 else "") or None
    device = pick_device()
    if model == "auto":
        model = "large-v3" if device == "cuda" else "small"

    import numpy as np
    from faster_whisper import WhisperModel

    # faster-whisper's own decoder (av) fails on some files: decode with ffmpeg.
    pcm = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", src, "-f", "f32le", "-ac", "1", "-ar", "16000", "-"],
        capture_output=True,
        check=True,
    ).stdout
    audio = np.frombuffer(pcm, np.float32)
    emit(event="start", device=device, model=model, duration=len(audio) / 16000)

    whisper = WhisperModel(
        model, device=device, compute_type="float16" if device == "cuda" else "int8"
    )
    segments, info = whisper.transcribe(
        audio, language=language, beam_size=5, vad_filter=True, initial_prompt=hint
    )
    count = 0
    with open(out + ".part", "w") as f:
        for s in segments:
            text = s.text.strip()
            if not text:
                continue
            f.write(f"[{int(s.start // 60):02d}:{int(s.start % 60):02d}] {text}\n")
            count += 1
            emit(event="progress", t=s.end)
    if count == 0:
        os.remove(out + ".part")
        emit(event="done", language=info.language, segments=0)
        return 3
    os.replace(out + ".part", out)
    emit(event="done", language=info.language, segments=count)
    return 0


if __name__ == "__main__":
    sys.exit(main())
