"""macOS end-to-end: local Alma and dsh, only the chat model is simulated."""

import concurrent.futures
import hashlib
import json
import os
import shutil
import signal
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error as er
import urllib.request as u
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

project = Path(__file__).resolve().parent.parent
t = Path(tempfile.mkdtemp(prefix="alma-v1-e2e.", dir="/private/tmp"))
print("Artifacts", t, flush=True)
out = t
alma = Path("/Applications/Alma.app/Contents/Resources/alma-server")
dsh = Path(shutil.which("dsh")).resolve()
node = next(p / "bin/node" for p in dsh.parents if (p / "bin/node").is_file())
root = dsh.parent.parent
for folder in ["home", "home/.codex", "data", "work", "plugins", "bin"]:
    (t / folder).mkdir()
from_url = os.environ.get("ALMA_DSH_VERIFY_GITHUB") == "1"
install_url = "https://github.com/liningbest/alma-dsh-compat"
artifact = os.environ.get("ALMA_DSH_ZIP")
if from_url:
    stable = json.loads((project / "STABLE.json").read_text())
    assert artifact and hashlib.sha256(Path(artifact).read_bytes()).hexdigest() == stable["sha256"]
if artifact:
    import zipfile

    with zipfile.ZipFile(artifact) as release:
        assert all(
            m.startswith("alma-dsh-compat/") and ".." not in Path(m).parts
            for m in release.namelist()
        )
        release.extractall(t / "unpacked")
    (t / "unpacked/alma-dsh-compat").rename(t / "bundle")
else:
    shutil.copytree(project / "dist/alma-dsh-compat", t / "bundle")
(t / "bin/dsh").write_text(
    f'#!/bin/sh\necho "started" >> "{t}/spawns"\nexec "{node}" "{dsh}" "$@" 2>>"{t}/dsh.log"\n'
)
(t / "bin/dsh").chmod(0o700)


def download(r):
    dest = t / (str(r["id"]) + ".tgz")
    if os.getenv("TGZ_CACHE"):
        shutil.copyfile(Path(os.environ["TGZ_CACHE"]) / dest.name, dest)
    else:
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "2",
                "--max-time",
                "35",
                "-o",
                str(dest),
                r["url"],
            ],
            check=True,
        )
    assert hashlib.sha256(dest.read_bytes()).hexdigest() == r["sha256"]


with concurrent.futures.ThreadPoolExecutor(5) as pool:
    list(
        pool.map(
            download,
            json.loads((project / "test/fixtures.json").read_text())["samples"],
        )
    )


def panel(op, *args):
    subprocess.run(
        ["node", str(project / "test/panel.mjs"), port, op, str(t), *args],
        check=True,
        timeout=55,
    )
    return json.loads((t / "state.json").read_text())


def start(tag, agent=False):
    policy = f"""(version 1)
(allow default)
(deny file-write*)
(allow file-write* (subpath "{t}") (literal "/dev/null") (literal "/dev/tty"))
(deny file-read-data (subpath "/Users"))
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
"""
    if from_url and tag == "local":
        policy += '(allow network-outbound (remote tcp "*:443") (remote udp "*:53") (remote unix-socket (literal "/private/var/run/mDNSResponder")))\n'
    if agent:
        policy += f'(allow file-read-data (subpath "{root}") (literal "{node}"))\n'
    env = dict(
        HOME=str(t / "home"),
        CODEX_HOME=str(t / "home/.codex"),
        TMPDIR=str(t) + "/",
        USER="localqa",
        ALMA_AUTO_UPDATE="0",
        ALMA_TOOL_APPROVAL="auto",
        ALMA_PLUGINS_DIR=str(t / "plugins"),
        ALMA_DATA_DIR=str(t / "data"),
        PATH=str(t / "bin") + ":/usr/bin:/bin",
        PILOT_API_KEY="dummy",
    )
    log = open(t / (tag + ".log"), "w")
    proc = subprocess.Popen(
        [
            "/usr/bin/sandbox-exec",
            "-p",
            policy,
            str(alma / "runtime/node"),
            str(alma / "lib/server.mjs"),
            "serve",
            "--port",
            port,
            "--data-dir",
            str(t / "data"),
        ],
        stdout=log,
        stderr=subprocess.STDOUT,
        env=env,
        start_new_session=True,
        cwd=t,
    )
    try:
        for i in range(130):
            if proc.poll() != None:
                raise RuntimeError("early exit")
            try:
                plugins = api("plugins")
                print(
                    tag,
                    [(p["id"], p.get("enabled"), p.get("error")) for p in plugins],
                    flush=True,
                )
                return proc
            except OSError:
                time.sleep(0.12)
        raise TimeoutError()
    except:
        stop(proc)
        raise


def stop(proc):
    if proc.poll() == None:
        proc.terminate()
        try:
            proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass


calls = []
case = "boot"
want = None
args = {}
sent = False


def save(file, data):
    (out / file).write_text(json.dumps(data, ensure_ascii=False, indent=1))


class Handler(BaseHTTPRequestHandler):
    def log_message(*a):
        pass

    def do_POST(self):
        global sent
        obj = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        tools = [v.get("function", {}).get("name", "") for v in obj.get("tools", [])]
        if not obj.get("stream"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(
                json.dumps(
                    dict(
                        id="mock",
                        model="gpt-4o",
                        object="chat.completion",
                        created=int(time.time()),
                        choices=[
                            dict(
                                index=0,
                                message=dict(role="assistant", content="Local test"),
                                finish_reason="stop",
                            )
                        ],
                    )
                ).encode()
            )
            return
        calls.append(obj)
        save(f"{case}-{len(calls)}.json", obj)
        name = next(
            (x for x in tools if want and (x == want or x.endswith("--" + want))), None
        )
        call = name and not sent
        print(case, "offered", len(tools), flush=True)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()

        def emit(delta, finish=None):
            msg = dict(
                id="test",
                object="chat.completion.chunk",
                model="gpt-4o",
                created=int(time.time()),
                choices=[dict(index=0, delta=delta, finish_reason=finish)],
            )
            self.wfile.write(("data: " + json.dumps(msg) + "\n\n").encode())

        emit({"role": "assistant", "content": None})
        if call:
            sent = True
            emit(
                dict(
                    tool_calls=[
                        dict(
                            index=0,
                            id="call_fixture" + str(len(calls)),
                            type="function",
                            function=dict(
                                name=name,
                                arguments=json.dumps(args, ensure_ascii=False),
                            ),
                        )
                    ]
                )
            )
        else:
            emit({"content": "DONE_" + case})
        emit({}, "tool_calls" if call else "stop")
        self.wfile.write(b"data: [DONE]\n\n")


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    port = str(s.getsockname()[1])
url = "http://127.0.0.1:" + port + "/api/"


def api(path, p=None, method=None):
    try:
        with u.urlopen(
            u.Request(
                url + path,
                data=None if p == None else json.dumps(p).encode(),
                method=method,
                headers={"Content-Type": "application/json"},
            ),
            timeout=100 if from_url and path == "plugins" else 12,
        ) as r:
            return json.loads(r.read() or b"null")
    except er.HTTPError as e:
        print(e, e.read()[:340])
        raise


def create():
    cfg = dict(
        type="custom",
        name="Local fixture",
        baseURL="http://127.0.0.1:%d/v1" % server.server_port,
        enabled=True,
        apiKey="dummy",
        models=["gpt-4o"],
        isResponseAPI=False,
    )
    prov = api("providers", cfg)
    return prov["id"] + ":" + cfg["models"][0]


def thread(model):
    th = api(
        "threads",
        dict(title="isolated test", model=model, workingDirectory=str(t / "work")),
    )
    return "threads/" + th["id"]


def run(th, model, key, tool=None, arguments={}, msg="pilot test", prompt=None, selection=None, native=False):
    global case, want, args, sent
    case = key
    want = tool
    args = arguments
    sent = False
    if model.endswith("gpt-4o") and tool:
        fields = {
            "tools": [
                "Skill" if tool == "Skill" else "plugin--alma-dsh-compat--" + tool
            ]
        }
        if selection is not None:
            fields["tools"] = selection
        if prompt:
            fields["skillIds"] = [prompt]
        update = api(th, fields, "PUT")
    before = len(calls)
    if native:
        previous = api(th)["tools"]
        ack = subprocess.check_output(["node", str(t / "bundle/send.mjs"), port, th.split("/")[-1], model], input=msg.encode())
        assert json.loads(ack)["started"] and api(th)["tools"] == previous
    else:
        api(th + "/send", dict(text=msg, model=model))
    for _ in range(145):
        time.sleep(0.12)
        m = api(th + "/messages")
        if "DONE_" + key in str(m):
            break
        if len(m) > 1 and "error" in str(m[-1].get("metadata", {})).lower():
            break
    save(key + "-messages.json", m)
    ok = "DONE_" + key in str(m)
    print(
        key,
        "done=",
        ok,
        "calls",
        len(calls) - before,
        "tool=",
        sent,
        str(m[-1])[-510:] if not ok else "",
        flush=True,
    )
    if not ok:
        raise ValueError(key)
    return calls[before:], m


def install():
    proc = start("local")
    try:
        api("settings", {"general": {"language": "zh"}}, "PUT")
        if from_url:
            assert not api("plugins")
            info = api("plugins", dict(sourcePath=install_url, source="url"))
            dest = t / "plugins" / "alma-dsh-compat"
            assert Path(info["sourcePath"]).resolve() == dest.resolve()
            for f in (t / "bundle").iterdir():
                assert (dest / f.name).read_bytes() == f.read_bytes(), f.name
            assert info["version"] == stable["version"]
            print("GitHub URL verified", install_url, len(list(dest.iterdir())), "root entries")
        else:
            info = api("plugins", dict(sourcePath=str(t / "bundle"), source="global"))
        print("installed parent", info["id"], info["version"])
        if not info.get("enabled"):
            api("plugins/alma-dsh-compat/enable", {})
        if from_url:
            # Only the URL installation needs HTTPS. The UI suite below checks
            # the offline update error, so reopen the same profile without it.
            stop(proc)
            proc = start("offline-after-url")
            active = api("plugins/alma-dsh-compat")
            assert active["enabled"] and active["version"] == stable["version"]
            assert not active.get("error")
        # The host serves /plugins before onStartup handlers finish.
        for _ in range(120):
            commands = api("plugins/commands")
            if any(c["id"] == "alma-dsh-compat.open" for c in commands):
                break
            time.sleep(0.1)
        else:
            raise TimeoutError("Plugin did not register its open command")
        print("commands", str(commands)[:180])
        api("plugins/execute-command", dict(commandId="alma-dsh-compat.open"))
        panel("ui")
        state = panel("install")
        panel("preview")
        assert len(state["installed"]) == 9
        assert not (t / "spawns").exists()
        assert len([r for r in state["installed"] if r["mode"] == "agent"]) == 3
        assert len([r for r in state["installed"] if r["running"]]) == 6
        return state
    finally:
        stop(proc)


def ordinary():
    proc = start("ordinary")
    try:
        restored = panel("status")
        assert len(restored["installed"]) == 9
        assert (
            len([s for s in api("skills")["skills"] if s["name"].startswith("dsh-")])
            == 8
        )
        assert not [r for r in restored["installed"] if r.get("error")]
        model = create()
        (t / "work/test.csv").write_text('项目,金额\n甲,128\n"乙,二",320\n')
        cases = [
            (
                "table",
                "table_ingest",
                dict(file=str(t / "work/test.csv"), expectedColumns=["项目", "金额"]),
                "乙,二 | 320",
            ),
            (
                "style",
                "humanize_check",
                dict(
                    text="在这个日新月异的时代，值得一提的是，我们将持续赋能，打造闭环，实现双赢。"
                ),
                "命中 4 处",
            ),
            (
                "overtime",
                "calculate_overtime",
                dict(
                    start_time="22:30",
                    end_time="01:00",
                    base_hourly_wage=80,
                    overtime_type="weekend",
                ),
                "400.00",
            ),
            ("units", "convert", dict(value=1, **{"from": "km", "to": "m"}), "1000 m"),
            (
                "actions",
                "suggest_actions",
                dict(
                    actions=[
                        dict(angle="stop", label="暂不操作"),
                        dict(angle="standard", label="检查结果", recommended=True),
                        dict(angle="standard", label="重复"),
                        dict(
                            angle="alternative", label="换个项目", opensNewSession=True
                        ),
                    ]
                ),
                "1. 检查结果（推荐）\n2. 换个项目（新会话）\n3. 暂不操作",
            ),
        ]
        for key, name, params, expected in cases:
            c, m = run(thread(model), model, key, name, params)
            assert len(c) == 2 and expected in c[1]["messages"][-1]["content"], key
            assert "output-available" in str(m)
            assert not any(
                "timing_report" == x["function"]["name"] for x in c[0]["tools"]
            )
            if key == "style":
                assert "直白工程同侪" not in str(c[0]["messages"])
        # Exercise the real Alma hook and SDK callback with identical empty inputs.
        shutil.copytree(project / "test/fixtures/session-memory/checker", t / "checker")
        panel("counter")
        a, b = thread(model), thread(model)
        ids = {}
        for tag, target, count in [("a", a, 1), ("b", b, 1), ("a", a, 2), ("b", b, 2)]:
            c, m = run(target, model, f"memory-{tag}{count}", "memory_check")
            assert len(c) == 2 and "output-available" in str(m)
            result = c[-1]["messages"][-1]["content"]
            instance, value = result.split(",")
            assert instance.startswith("instance=") and value == f"calls={count}"
            assert ids.setdefault(tag, instance) == instance
        assert ids["a"] != ids["b"]
        # 0.4.3085 can keep offering the original tool on the disabled turn.
        # Check both the real model payload and the independent execution gate.
        c, m = run(a, model, "memory-off", "memory_check",
                   selection=["plugin--alma-dsh-compat--convert"])
        assert "calls=3" not in str(m)
        denied = len(c) == 2
        if denied:
            assert "本轮未勾选" in str(c[-1]["messages"][-1])
        for _ in range(2):
            api("plugins/refresh", {})
            assert api("plugins/alma-dsh-compat")["enabled"]
        marker = "本轮已重新勾选 plugin--alma-dsh-compat--memory_check"
        for target, tag, count in [(b, "b", 3), (a, "a", 3), (a, "a", 4)]:
            c, m = run(target, model, f"reselect-{tag}{count}", "memory_check")
            assert len(c) == 2
            assert (marker in str(c[0]["messages"])) == (denied and tag == "a" and count == 3)
            assert c[-1]["messages"][-1]["content"] == f"{ids[tag]},calls={count}"
            assert marker not in str(m)
        api("plugins/alma-dsh-compat/disable", {})
        api("plugins/alma-dsh-compat/enable", {})
        c, m = run(a, model, "after-disable", "memory_check")
        result = c[-1]["messages"][-1]["content"]
        assert result.endswith(",calls=1") and ids["a"] not in result
        panel("remove", "temp-isolation-counter")
        skills = [s for s in api("skills")["skills"] if s["name"].startswith("dsh-")]
        assert len(skills) == 8, skills
        for i, s in enumerate(skills):
            c, m = run(
                thread(model),
                model,
                "skill" + str(i),
                "Skill",
                {"skill": s["name"]},
                prompt=s["id"],
            )
            content = api("skills/" + s["id"])["content"].strip()
            assert len(content) > 200 and content in c[-1]["messages"][-1]["content"]
            if "citation-audit" in s["name"]:
                assert "cite_verify" in content
        for k, n, a, expect in [
            (
                "missing",
                "table_ingest",
                {"file": str(t / "work/missing.csv")},
                "ENOENT",
            ),
            (
                "invalid",
                "calculate_overtime",
                dict(base_hourly_wage=80, duration_hours=2, start_time="10:00"),
                "not both",
            ),
            (
                "unknown",
                "convert",
                dict(value=2, **{"from": "m", "to": "kg"}),
                "unknown unit",
            ),
        ]:
            c, m = run(thread(model), model, k, n, a)
            assert "output-error" in str(m) and expect in str(m)
        panel("configure", "dsh-table-ingest", "native", "false")
        c, m = run(thread(model), model, "disabled", "table_ingest", cases[0][2])
        assert len(c) == 1 and not sent
        panel("configure", "dsh-table-ingest", "native", "true")
        c, m = run(thread(model), model, "enabled", "table_ingest", cases[0][2])
        assert len(c) == 2 and "乙,二 | 320" in str(m)
        api("plugins/alma-dsh-compat/disable", {})
        assert not [s for s in api("skills")["skills"] if s["name"].startswith("dsh-")]
        assert (
            len(
                json.loads((agentHome / "profiles/acp/package.json").read_text())[
                    "dsh"
                ]["profile"]["bundles"]
            )
            == 2
        )
        c, m = run(thread(model), model, "parentoff", "convert", cases[3][2])
        assert len(c) == 1 and not sent
        api("plugins/alma-dsh-compat/enable", {})
        assert len(panel("status")["installed"]) == 9
        c, m = run(thread(model), model, "parenton", "convert", cases[3][2])
        assert "1000 m" in str(m)
        assert not (t / "spawns").exists()
    finally:
        stop(proc)


def agent(tag):
    proc = start(tag, True)
    try:
        enabled = tag != "agentoff"
        if tag != "agenton":
            for n in ["dsh-message-datetime", "dsh-secret-scrub", "dsh-answer-timing"]:
                panel("configure", n, "agent", str(enabled).lower())
        if tag == "fallback":
            panel("configure", "dsh-direct-human-style", "agent", "true")
        profile = agentHome / "profiles/acp"
        patch = [
            dict(
                id="llm-pi-ai",
                config=dict(
                    providers={
                        "pilot": dict(
                            apiKeyEnv="PILOT_API_KEY",
                            api="openai-completions",
                            baseURL="http://127.0.0.1:%d/v1" % server.server_port,
                            models=[dict(id="gpt-4o", name="Pilot")],
                        )
                    }
                ),
            ),
            dict(id="acp", config=dict(provider="pilot", model="gpt-4o")),
        ]
        (profile / "cordis.patch.yml").write_text(json.dumps(patch))
        ledger = agentHome / "timing/turns.jsonl"
        count = len(ledger.read_text().splitlines()) if ledger.exists() else 0
        panel("connect")
        model = (t / "provider").read_text() + ":default"
        th = thread(model)
        dummy = "sk-" + "1234abcd" * 4
        c, m = run(th, model, tag + "first", msg="verify CLOCK PILOT " + dummy)
        raw = str(c[0]["messages"])
        assert ("[REDACTED:deepseek-key]" in raw) == enabled and (
            dummy in raw
        ) != enabled
        assert dummy in str(m)
        assert ("Current time:" in raw) == enabled
        assert ("直白工程同侪" in c[0]["messages"][0]["content"]) == (tag == "fallback")
        c, m = run(
            th,
            model,
            tag + "second",
            "timing_report",
            {"scope": "turn", "turn": 1},
            "check previous timing",
        )
        assert ("Last turn ended:" in str(c[0]["messages"])) == enabled
        records = (
            [json.loads(line) for line in ledger.read_text().splitlines()[count:]]
            if ledger.exists()
            else []
        )
        assert len(records) == (2 if enabled else 0)
        if enabled:
            report = c[-1]["messages"][-1]["content"]
            # dsh-answer-timing 1.0.1 changes precision at 1s, 10s and 60s.
            ms = int(records[0]["elapsedMs"] + 0.5)
            if ms < 1000:
                duration = f"{ms}ms"
            elif ms < 60000:
                # Match JavaScript toFixed, including its rounding at ties.
                from decimal import Decimal, ROUND_HALF_UP

                precision = Decimal("0.1" if ms < 10000 else "1")
                duration = str(Decimal(ms / 1000).quantize(precision, rounding=ROUND_HALF_UP)) + "s"
            else:
                minutes, rest = divmod(ms, 60000)
                seconds = (rest + 500) // 1000
                duration = f"{minutes}m" + (f"{seconds:02d}s" if seconds else "")
            assert "本次 " + duration in report and report in str(m)
            print("agent ledger", report)
        else:
            assert not sent
    finally:
        stop(proc)



def cold():
    proc = start("before-restart")
    try:
        panel("counter")
        assert panel("resumeMemory", "on")["resumeMemory"]
        model = create()
        a, b = thread(model), thread(model)
        ids = {}
        for tag, th in [("a", a), ("b", b)]:
            c, m = run(th, model, "before-restart-" + tag, "memory_check")
            raw = c[-1]["messages"][-1]["content"]
            ids[tag], count = raw.split(",")
            assert count == "calls=1"
        assert ids["a"] != ids["b"]
        assert len(list(t.rglob("memory-v1/*/*/*/*/state"))) == 2
    finally:
        # Only kill the isolated fixture process group, after both successful writes.
        if proc.poll() is None:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait(timeout=5)
    proc = start("after-restart")
    try:
        assert panel("status")["resumeMemory"]
        off = ["Read", "Glob"]
        c, m = run(a, model, "off-after-restart", "memory_check", selection=off, native=True)
        assert api(a)["tools"] == off
        assert len(c) == 1 and not any(x["function"]["name"].endswith("memory_check") for x in c[0]["tools"])
        assert "AI_NoSuchToolError" not in str(m)
        for tag, th in [("b", b), ("a", a)]:
            c, m = run(th, model, "after-restart-" + tag, "memory_check", native=True)
            assert c[-1]["messages"][-1]["content"] == ids[tag] + ",calls=2"
            assert any(x["function"]["name"].endswith("memory_check") for x in c[0]["tools"])
            assert "AI_NoSuchToolError" not in str(m)
        assert not panel("resumeMemory", "off")["resumeMemory"]
        assert not list(t.rglob("memory-v1/*/*/*/*/state"))
        current = thread(model)
        for i, enabled in enumerate([False, True, False, True, False, True]):
            c, m = run(current, model, "new-off-" + str(i), "memory_check",
                       selection=None if enabled else off, native=True)
            offered = [x["function"]["name"] for x in c[0]["tools"]]
            assert any(x.endswith("memory_check") for x in offered) == enabled
            assert len(c) == 1 + enabled and "AI_NoSuchToolError" not in str(m)
            # The model sees current selection after a previous call. Alma's
            # stored user messages and tool catalogue stay unmodified.
            marker = "[Alma · 本轮工具权限]"
            assert marker not in str(m)
            if i >= 2:
                latest = next(x for x in reversed(c[0]["messages"]) if x["role"] == "user")
                assert marker in str(latest)
                assert ("plugin--alma-dsh-compat--memory_check" in str(latest)) == enabled
            if enabled:
                assert c[-1]["messages"][-1]["content"].endswith(",calls=" + str((i+1)//2))
        # Control for Alma's own legacy endpoint without the desktop tool list.
        control = thread(model)
        run(control, model, "legacy-off", "memory_check", selection=off)
        c, _ = run(control, model, "legacy-on", "memory_check")
        print("legacy /send offers newly selected tool", len(c) == 2, flush=True)
        assert not list(t.rglob("memory-v1/*/*/*/*/state"))
        panel("remove", "temp-isolation-counter")
    finally:
        stop(proc)


if __name__ == "__main__":
    state = install()
    agentHome = Path(state["agent"]["home"])
    ordinary()
    cold()
    for tag in ["agenton", "agentoff", "fallback"]:
        agent(tag)
    proc = start("remove")
    try:
        status = panel("remove", *[r["name"] for r in state["installed"]])
        assert not status["installed"]
        assert not [s for s in api("skills")["skills"] if s["name"].startswith("dsh-")]
        api("plugins/alma-dsh-compat", method="DELETE")
        assert not [p for p in api("plugins") if p["id"] == "alma-dsh-compat"]
        print("Total model requests", len(calls))
        print(
            "PASS: 9 packages; panel, tools, skills, ACP, parent toggle, restarts and uninstall"
        )
    finally:
        stop(proc)
