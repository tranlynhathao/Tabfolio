#!/usr/bin/env python3
"""Tabfolio backup helper: a native messaging host that writes Tabfolio's backup files.

The browser starts it for one message and reads one reply (Chrome native messaging: a 4-byte
length in native byte order, then UTF-8 JSON). It writes only inside its backup folder, so
backups happen in the background with no download, dialog or notification.

Messages:
  {"op": "ping"}                                   -> {"ok": true, "dir": ..., "version": 1}
  {"op": "write", "files": [{"path", "text"}]}     -> {"ok": true, "dir": ..., "written": n}
  {"op": "show"}                                   -> reveals the folder in Finder or the file manager
  {"op": "info"}                                   -> {"ok": true, "dir": ..., "latest": {"mtime", "size"} or null}
  {"op": "read", "path", "offset"}                 -> {"ok": true, "text": part, "next": offset or null}

A backup is read in parts, since a reply to the browser may not exceed 1 MB.

The folder is $TABFOLIO_BACKUP_DIR, else "dir" in config.json beside this script, else
~/Library/Application Support/Tabfolio/Backups (macOS) or ~/.local/share/tabfolio/backups.
"""
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
import time

VERSION = 1
MAX_FILES = 16
MAX_TEXT = 64 * 1024 * 1024
READ_PART = 150000  # characters: at most about 900 KB of JSON even if every one is escaped
LATEST = "Tabfolio-latest.json"
PART = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._-]{0,99}$")


def backup_dir():
    if os.environ.get("TABFOLIO_BACKUP_DIR"):
        return os.path.abspath(os.path.expanduser(os.environ["TABFOLIO_BACKUP_DIR"]))
    config = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")
    try:
        with open(config, encoding="utf-8") as f:
            chosen = json.load(f).get("dir")
        if chosen:
            return os.path.abspath(os.path.expanduser(chosen))
    except (OSError, ValueError):
        pass
    if sys.platform == "darwin":
        return os.path.expanduser("~/Library/Application Support/Tabfolio/Backups")
    return os.path.expanduser("~/.local/share/tabfolio/backups")


def target(root, path):
    """The file a relative path names inside root; refuses anything that could leave it."""
    if not isinstance(path, str):
        raise ValueError("bad path")
    parts = path.split("/")
    if not 1 <= len(parts) <= 3 or not all(PART.match(p) and ".." not in p for p in parts):
        raise ValueError("bad path: " + path[:120])
    full = os.path.abspath(os.path.join(root, *parts))
    if os.path.commonpath([root, full]) != root:
        raise ValueError("bad path: " + path[:120])
    return full


def write(root, files):
    if not isinstance(files, list) or not 0 < len(files) <= MAX_FILES:
        raise ValueError("bad file list")
    plan = []
    for f in files:
        text = f.get("text") if isinstance(f, dict) else None
        if not isinstance(text, str) or len(text) > MAX_TEXT:
            raise ValueError("bad file text")
        plan.append((target(root, f.get("path")), text))
    for full, text in plan:
        folder = os.path.dirname(full)
        os.makedirs(folder, exist_ok=True)
        # Written beside the file, then renamed over it: a crash never leaves half a backup.
        fd, tmp = tempfile.mkstemp(prefix=".tabfolio-", dir=folder)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as out:
                out.write(text)
                out.flush()
                os.fsync(out.fileno())
            os.replace(tmp, full)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
    return len(plan)


def info(root):
    path = os.path.join(root, LATEST)
    try:
        st = os.stat(path)
    except OSError:
        return None
    return {"mtime": int(st.st_mtime * 1000), "size": st.st_size}


def read(root, path, offset):
    if not isinstance(path, str) or not path.endswith(".json"):
        raise ValueError("bad path")
    if not isinstance(offset, int) or offset < 0:
        raise ValueError("bad offset")
    full = target(root, path)
    if os.path.getsize(full) > MAX_TEXT:
        raise ValueError("file too large")
    with open(full, encoding="utf-8") as f:
        text = f.read()
    end = offset + READ_PART
    return {"text": text[offset:end], "next": end if end < len(text) else None}


def show(root):
    os.makedirs(root, exist_ok=True)
    opener = ["open"] if sys.platform == "darwin" else ["xdg-open"]
    subprocess.Popen(opener + [root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def handle(message):
    root = backup_dir()
    op = message.get("op") if isinstance(message, dict) else None
    if op == "ping":
        return {"ok": True, "dir": root, "version": VERSION}
    if op == "write":
        return {"ok": True, "dir": root, "written": write(root, message.get("files"))}
    if op == "info":
        return {"ok": True, "dir": root, "latest": info(root)}
    if op == "read":
        return {"ok": True, **read(root, message.get("path"), message.get("offset", 0))}
    if op == "show":
        show(root)
        return {"ok": True, "dir": root}
    raise ValueError("unknown op")


def read_message(stream):
    head = stream.read(4)
    if len(head) != 4:
        return None
    (size,) = struct.unpack("=I", head)
    if size > MAX_TEXT * 2:
        raise ValueError("message too large")
    return json.loads(stream.read(size).decode("utf-8"))


def send(stream, reply):
    data = json.dumps(reply, ensure_ascii=False).encode("utf-8")
    stream.write(struct.pack("=I", len(data)) + data)
    stream.flush()


LOG_LIMIT = 64 * 1024


def log(line):
    """One line per call in helper.log beside this script (kept small): when and how it went."""
    here = os.path.dirname(os.path.abspath(__file__))
    if not os.path.exists(os.path.join(here, "tabfolio-backup")):
        return  # Not an installed helper (run from the source tree, as in the tests).
    path = os.path.join(here, "helper.log")
    try:
        if os.path.exists(path) and os.path.getsize(path) > LOG_LIMIT:
            with open(path, encoding="utf-8", errors="replace") as f:
                keep = f.read()[-LOG_LIMIT // 2 :]
            with open(path, "w", encoding="utf-8") as f:
                f.write(keep)
        with open(path, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + line + "\n")
    except OSError:
        pass


def main():
    op = "?"
    try:
        message = read_message(sys.stdin.buffer)
        if message is None:
            log("no message")
            return
        op = message.get("op", "?") if isinstance(message, dict) else "?"
        reply = handle(message)
    except Exception as e:  # The browser shows the reason in Tabfolio's settings.
        reply = {"ok": False, "error": str(e)[:300]}
    log(op + (" ok" if reply.get("ok") else " error: " + reply.get("error", "")))
    send(sys.stdout.buffer, reply)


if __name__ == "__main__":
    main()
