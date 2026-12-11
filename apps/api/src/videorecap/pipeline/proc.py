import asyncio
import contextlib
from collections.abc import Sequence


def kill(proc: asyncio.subprocess.Process) -> None:
    with contextlib.suppress(ProcessLookupError):
        proc.kill()


def tail(stderr: bytes, lines: int) -> str:
    return " ".join(stderr.decode(errors="replace").strip().split("\n")[-lines:])


async def run(cmd: Sequence[str], what: str) -> str:
    """Runs a command to the end; a cancelled job kills it. Returns stdout then stderr."""
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    try:
        out, err = await proc.communicate()
    except asyncio.CancelledError:
        kill(proc)
        await proc.wait()
        raise
    if proc.returncode != 0:
        raise RuntimeError(f"{what} : {tail(err, 3)}")
    return out.decode(errors="replace") + err.decode(errors="replace")
