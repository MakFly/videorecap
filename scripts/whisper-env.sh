#!/usr/bin/env bash
# Runs a command with LD_LIBRARY_PATH pointing at the CUDA libraries pip
# installed in the videorecap venv (CTranslate2 does not find them alone).
#
#   scripts/whisper-env.sh <python> <args...>
set -euo pipefail

python="$1"
site="$("$python" -c 'import site; print(site.getsitepackages()[0])')"
export LD_LIBRARY_PATH="$site/nvidia/cublas/lib:$site/nvidia/cudnn/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "$@"
