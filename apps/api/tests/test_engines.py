import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from videorecap.config import DEFAULT_SETTINGS
from videorecap.engines import EngineError, make_engine
from videorecap.engines.claude_code import ClaudeCodeEngine
from videorecap.engines.local import list_local_models

pytestmark = pytest.mark.anyio


@pytest.fixture(scope="module")
def local_server():
    """A fake OpenAI-compatible server on a free port; records the last chat body."""
    seen: dict = {}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            pass

        def reply(self, body: dict) -> None:
            data = json.dumps(body).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            self.reply({"data": [{"id": "gemma4:26b"}]})

        def do_POST(self):
            seen["body"] = json.loads(self.rfile.read(int(self.headers["content-length"])))
            self.reply({"choices": [{"message": {"content": " # Compte rendu "}}]})

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}/v1", seen
    server.shutdown()


def local(url: str, **extra):
    return DEFAULT_SETTINGS.model_copy(
        update={"engine": "local", "local_url": url, "local_model": "m", **extra}
    )


async def test_the_local_engine_sends_system_text_and_images_in_the_openai_shape(local_server):
    url, seen = local_server
    out = await make_engine(local(url)).complete(
        "S", "T", [{"media_type": "image/jpeg", "data": "QUJD"}]
    )
    assert out == "# Compte rendu"
    assert seen["body"]["model"] == "m"
    assert seen["body"]["messages"][0] == {"role": "system", "content": "S"}
    assert "data:image/jpeg;base64,QUJD" in json.dumps(seen["body"]["messages"][1])


async def test_the_local_engine_names_the_address_when_the_server_is_down():
    with pytest.raises(EngineError, match="http://127.0.0.1:9/v1"):
        await make_engine(local("http://127.0.0.1:9/v1")).complete("S", "T")


def test_vision_on_the_local_engine_without_a_vision_model_is_refused():
    with pytest.raises(EngineError):
        make_engine(local("http://127.0.0.1:9/v1"), "vision")


async def test_the_local_model_list_comes_from_models(local_server):
    url, _ = local_server
    assert await list_local_models(url) == ["gemma4:26b"]


def fake_claude(folder: Path, script: str) -> str:
    bin = folder / "claude"
    bin.write_text(f"#!/usr/bin/env bash\n{script}")
    bin.chmod(0o755)
    return str(bin)


async def test_the_claude_code_engine_runs_claude_p_isolated_with_images_from_an_empty_folder(
    tmp_path,
):
    bin = fake_claude(
        tmp_path,
        f"""printf '%s\\n' "$@" > "{tmp_path}/args"
pwd > "{tmp_path}/cwd"
ls -A > "{tmp_path}/files"
cat > "{tmp_path}/stdin"
echo '{{"type":"system","subtype":"init"}}'
echo '{{"type":"result","subtype":"success","is_error":false,"result":" # CR "}}'
""",
    )
    engine = ClaudeCodeEngine(DEFAULT_SETTINGS.model_copy(update={"engine": "claude-code"}), bin)
    out = await engine.complete("S", "T", [{"media_type": "image/jpeg", "data": "QUJD"}])
    assert out == "# CR"
    args = (tmp_path / "args").read_text().split("\n")
    for flag in ["-p", "--no-session-persistence", "--input-format", "stream-json"]:
        assert flag in args
    assert args[args.index("--tools") + 1] == ""
    assert args[args.index("--setting-sources") + 1] == "project"
    assert args[args.index("--system-prompt") + 1] == "S"
    assert args[args.index("--model") + 1] == DEFAULT_SETTINGS.anthropic_model
    assert (tmp_path / "files").read_text() == ""
    assert not Path((tmp_path / "cwd").read_text().strip()).exists()
    sent = json.loads((tmp_path / "stdin").read_text())
    assert sent["message"]["content"] == [
        {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": "QUJD"}},
        {"type": "text", "text": "T"},
    ]


async def test_the_claude_code_engine_reports_claudes_own_error(tmp_path):
    bin = fake_claude(
        tmp_path,
        """cat > /dev/null
echo '{"type":"result","subtype":"success","is_error":true,"result":"Not logged in"}'
exit 1
""",
    )
    engine = ClaudeCodeEngine(DEFAULT_SETTINGS.model_copy(update={"engine": "claude-code"}), bin)
    with pytest.raises(EngineError, match="Not logged in"):
        await engine.complete("S", "T")
