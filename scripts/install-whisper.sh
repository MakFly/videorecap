#!/usr/bin/env bash
# Creates the Python environment videorecap uses for transcription, in .venv/
# next to this repository (or in VIDEORECAP_VENV). On a machine with an NVIDIA
# driver it also installs cuBLAS 12 and cuDNN 9, which faster-whisper needs on
# the GPU and does not bring itself. Without a GPU, transcription runs on CPU.
#
#   scripts/install-whisper.sh
#
# Needs uv and ffmpeg. Whisper models download on first use (~/.cache/huggingface).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
venv="${VIDEORECAP_VENV:-$root/.venv}"

for cmd in uv ffmpeg; do
  command -v "$cmd" >/dev/null || { echo "missing: $cmd" >&2; exit 1; }
done

uv venv -q --allow-existing "$venv"
packages=(faster-whisper)
if command -v nvidia-smi >/dev/null && nvidia-smi -L >/dev/null 2>&1; then
  packages+=(nvidia-cublas-cu12 'nvidia-cudnn-cu12==9.*')
fi
uv pip install -q --python "$venv/bin/python" "${packages[@]}"

"$root/scripts/whisper-env.sh" "$venv/bin/python" -I "$root/worker/transcribe.py" --probe
