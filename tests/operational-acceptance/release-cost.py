"""Paired macOS WebView runs. Each run uses a fresh synthetic fixture profile."""
import argparse
import json
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument("apps", nargs="+", type=Path)
parser.add_argument("--repeat", type=int, default=1)
parser.add_argument("--routes", nargs="+", default=["general", "manual"])
args = parser.parse_args()
fixture = Path(__file__).resolve().parents[1] / "native-opencode/fixture.cjs"
if sys.platform != "darwin":
    parser.error("This probe measures macOS wait4 RSS in bytes")


def run(app, route):
    entry = {"route": route, "index": 0, "term": "服務版本需要核對", "independent": True}
    with tempfile.TemporaryDirectory() as tmp:
        log = Path(tmp) / "stats"
        wrapper = Path(tmp) / "measure"
        wrapper.write_text(f"""#!/usr/bin/python3
import ctypes, os, sys, time, json
from pathlib import Path
exe = {str(app.resolve())!r}
start = time.monotonic()
pid = os.fork()
if not pid:
    os.execv(exe, [exe] + sys.argv[1:])
# Darwin <sys/proc_info.h> PROC_PIDTASKINFO=4, proc_taskinfo begins
# with virtual and resident size. Sample the desktop PID alone as well
# as collecting wait4 resource usage including reaped child processes.
lib = ctypes.CDLL("/usr/lib/libproc.dylib")
info = (ctypes.c_uint64 * 12)()
peak = 0
while True:
    if lib.proc_pidinfo(pid, 4, 0, ctypes.byref(info), ctypes.sizeof(info)) == ctypes.sizeof(info):
        peak = max(peak, info[1])
    done, status, usage = os.wait4(pid, os.WNOHANG)
    if done:
        break
    time.sleep(0.02)
if not peak:
    raise RuntimeError("missing desktop task information")
elapsed = time.monotonic() - start
size = sum(p.stat().st_size for p in Path(os.environ['ADE_TEST_HOME']).rglob('*.sqlite*') if p.is_file())
with open({str(log)!r}, 'a') as out:
    print(json.dumps(dict(wall_s=elapsed, cpu_s=usage.ru_utime+usage.ru_stime,
                          rss_mib=usage.ru_maxrss/1048576, desktop_mib=peak/1048576, sqlite_bytes=size)), file=out)
sys.exit(os.waitstatus_to_exitcode(status))
""")
        wrapper.chmod(0o700)
        child = subprocess.run(["node", str(fixture), "--company", str(wrapper)],
                               env=dict(os.environ, ADE_ENTRY_ACCEPTANCE=json.dumps(entry)),
                               text=True, capture_output=True, timeout=210)
        output = child.stdout + child.stderr
        result = re.search(r"^ENTRY_RESULT=(.+)$", output, re.M)
        row = result and json.loads(result[1])
        if (child.returncode or not row or row["status"] != "PASS"
                or row["modelTurnsObserved"] != 1 or row["stage"] != "visible-answer"
                or "PASS profile unchanged, OpenCode and MCP workers stopped" not in output):
            raise RuntimeError(output[-1500:])
        # Only the initial app lifetime, excluding any restart checks.
        return json.loads(log.read_text().splitlines()[0])


for route in args.routes:
    samples = [[] for app in args.apps]
    for i in range(args.repeat):
        order = list(range(len(args.apps)))
        for k in order[::-1] if i % 2 else order:
            data = run(args.apps[k], route)
            samples[k].append(data)
            print(json.dumps(dict(route=route, app=k, run=i, **data)), flush=True)
    for k, rows in enumerate(samples):
        print(json.dumps(dict(route=route, app=k,
            median={key: statistics.median(row[key] for row in rows) for key in rows[0]},
            maximum={key: max(row[key] for row in rows) for key in rows[0]})), flush=True)
