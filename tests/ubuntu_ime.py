"""Exercise the real Linux WebView in a private X11 and D-Bus session."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time


def run(*args):
    return subprocess.check_output(args, text=True, timeout=6).strip()


def wait_for(label, check):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(0.1)
    raise AssertionError("Timed out waiting for " + label)


def key(*keys):
    run("xdotool", "key", "--delay", "90", *keys)


def start_input_method(engine):
    if engine == "fcitx":
        config = Path.home() / ".config/fcitx5"
        config.mkdir(parents=True, exist_ok=True)
        (config / "profile").write_text(
            "[Groups/0]\nName=Default\nDefault Layout=us\nDefaultIM=pinyin\n\n"
            "[Groups/0/Items/0]\nName=keyboard-us\n\n[Groups/0/Items/1]\nName=pinyin\n\n"
            "[GroupOrder]\n0=Default\n"
        )
        subprocess.run(["fcitx5", "-d", "--disable=wayland,waylandim"], check=True, timeout=6)
    else:
        subprocess.run(["ibus-daemon", "-drx", "--emoji-extension=disable"],
                       check=True, timeout=6)


def exercise(binary, engine):
    import pyatspi

    start_input_method(engine)
    desktop = pyatspi.Registry.getDesktop(0)
    app = subprocess.Popen([binary])

    def find(name):
        if app.poll() is not None:
            raise AssertionError("ADE exited before the input test")
        return pyatspi.findDescendant(
            desktop, lambda el: el.getRole() == pyatspi.ROLE_ENTRY and el.name == name
        )

    def edit(el):
        def value():
            return el.queryText().getText(0, -1)

        wait_for("focus", lambda: el.getState().contains(pyatspi.STATE_FOCUSED))
        key("ctrl+v")
        wait_for("paste", lambda: value() == "中文")
        key("ctrl+a", "BackSpace")
        wait_for("empty field", lambda: not value())
        # Standard Zhuyin ㄓㄨㄥ ㄨㄣˊ or Pinyin. Keep the composition open
        # across an ADE workspace refresh before accepting the candidate.
        if engine == "chewing":
            key("5", "j", "slash", "space", "j", "p", "6")
        else:
            key(*"zhongwen")
        time.sleep(0.65)
        preview = value()
        if engine == "chewing":
            key("Down", "1", "Return")
        else:
            key("space")
        time.sleep(0.65)
        committed = value()
        print(f"{engine} {el.name} paste=OK preedit={preview!r} committed={committed!r}", flush=True)
        if not preview:
            raise AssertionError("No inline preedit before selecting the candidate")
        if committed != "中文" or not el.getState().contains(pyatspi.STATE_FOCUSED):
            raise AssertionError("Candidate was lost, changed or submitted")

    try:
        question = wait_for("composer", lambda: find("傳訊給值班 Agent"))
        window = run("xdotool", "search", "--onlyvisible", "--name", "^Oncall ADE$").splitlines()[-1]
        run("xdotool", "windowfocus", "--sync", window)
        question.queryComponent().grabFocus()
        if engine == "fcitx":
            run("fcitx5-remote", "-o")
            run("fcitx5-remote", "-s", "pinyin")
            wait_for("Pinyin", lambda: run("fcitx5-remote", "-n") == "pinyin")
        else:
            subprocess.run(["ibus", "engine", engine], timeout=5)
            wait_for("IBus engine", lambda: run("ibus", "engine") == engine)
        subprocess.run(["xclip", "-selection", "clipboard"], input="中文".encode(), check=True)
        edit(question)
        key("ctrl+f")
        edit(wait_for("case search", lambda: find("搜尋單號、標題或服務")))
        key("Escape")
        if question.queryText().getText(0, -1) != "中文":
            raise AssertionError("Lost the draft after leaving case search")
        question.queryComponent().grabFocus()
        wait_for("composer focus", lambda: question.getState().contains(pyatspi.STATE_FOCUSED))
        key("Return")
        wait_for("ordinary Enter", lambda: not question.queryText().getText(0, -1))
        print(f"PASS {engine} kept draft and sent with a separate Enter")
    finally:
        app.terminate()
        app.wait(timeout=5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("binary", type=Path)
    parser.add_argument("engine", choices=["chewing", "libpinyin", "fcitx"], nargs="?", default="chewing")
    args = parser.parse_args()
    # A dedicated HOME, display, clipboard and input service avoid touching
    # the user's settings, desktop, OpenCode profile or real company data.
    with tempfile.TemporaryDirectory() as home:
        profile = Path(home) / "profile.json"
        profile.write_text('{"chatgpt":false}')
        module = "fcitx" if args.engine == "fcitx" else "ibus"
        env = dict(PATH=os.environ["PATH"], HOME=home, LANG="C.UTF-8", XDG_RUNTIME_DIR=home,
                   ADE_PROFILE=str(profile), GDK_BACKEND="x11", GTK_IM_MODULE=module,
                   XMODIFIERS="@im=" + module, WEBKIT_DISABLE_DMABUF_RENDERER="1",
                   GTK_MODULES="atk-bridge")
        sys.exit(subprocess.call(
            ["xvfb-run", "-a", "dbus-run-session", "--", sys.executable, "-B", "-c",
             "from ubuntu_ime import exercise; import sys; exercise(*sys.argv[1:])",
             str(args.binary.resolve(strict=True)), args.engine],
            cwd=Path(__file__).resolve().parent, env=env, timeout=60
        ))
