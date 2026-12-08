#!/usr/bin/env python3
"""Ask Tabfolio, from a terminal or a script, to act on the browser's windows and tabs.

The command goes to the agent inbox of the Tabfolio helper (see tabfolio_backup.py). While the
browser runs, Tabfolio keeps a connection to the helper open and answers within a second (setting
"Let local agents … control windows and tabs"; without it Tabfolio looks every 30 seconds once it
has noticed the inbox). Creating the inbox (any command does) turns it on; `off` removes it again.
Results are printed as JSON.

  tabfolio-agent windows                 open windows: id, workspace, tab count, tab groups
  tabfolio-agent workspaces              saved workspaces: id, name, open windows, tab count
  tabfolio-agent tabs [--window ID | --workspace NAME] [--query TEXT]
                                         tabs: id, window, title, address, group, pinned, pending
  tabfolio-agent group --workspace NAME --title TITLE [--color C] [--open] [--reuse OLD] URL...
                                         gather pages into a named group (nothing opened twice)
  tabfolio-agent do OP [KEY=VALUE ...]   any action below; a VALUE is read as JSON when it parses
  tabfolio-agent run FILE|-              commands as JSON: one object or a list
  tabfolio-agent off                     turn the inbox off

Actions for `do` (tab ids come from `tabs`; window ids from `windows`):
  focus tab=ID | window=ID | workspace=NAME
  open urls='["https://…"]' [window=ID | workspace=NAME | newWindow=true] [active=true] [pending=true]
  move tabs='[ID,…]' to='{"window":ID}' | to='{"workspace":"NAME"}' | to='{"newWindow":true}' [index=N]
  close tabs='[ID,…]'            pin / mute tabs='[…]' [pinned=false | muted=false]
  reload tabs='[…]'              discard tabs='[…]'   (free memory; the selected tab is kept)
  group-tabs tabs='[…]' [title=T] [color=C] [collapsed=true]      ungroup tabs='[…]'
  group-edit (window=ID | workspace=NAME) title=T [newTitle=T2] [color=C] [collapsed=true|false]
  sort workspace=NAME [how=domain|alpha|dedupe]
  workspace-open workspace=NAME [eager=true]     workspace-close workspace=NAME
  workspace-save (window=ID | workspace=…) name=NAME           workspace-suspend workspace=NAME
  merge from='[WINDOW,…]' (window=ID | workspace=NAME)         split tabs='[…]' [beside=false]
  save (tabs='[…]' | group=TITLE [workspace=NAME] | workspace=NAME) [format=html,pdf,png,md|both|all]
       [paper=long|a4|letter] [activate=true] [lazy=false]   files in Downloads/Tabfolio/…
  read tab=ID [selection=true]   the page's readable text as Markdown, in the reply (nothing written)

--timeout SECONDS (default 120) bounds the wait; --no-wait prints the command ids instead.
"""
import argparse
import json
import os
import shutil
import sys
import tempfile
import time
import uuid

COLORS = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"]


def agent_dir():
    if os.environ.get("TABFOLIO_AGENT_DIR"):
        return os.path.abspath(os.path.expanduser(os.environ["TABFOLIO_AGENT_DIR"]))
    config = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")
    try:
        with open(config, encoding="utf-8") as f:
            chosen = json.load(f).get("agentDir")
        if chosen:
            return os.path.abspath(os.path.expanduser(chosen))
    except (OSError, ValueError):
        pass
    if sys.platform == "darwin":
        return os.path.expanduser("~/Library/Application Support/Tabfolio/Agent")
    return os.path.expanduser("~/.local/share/tabfolio/agent")


def send(root, commands):
    inbox = os.path.join(root, "inbox")
    os.makedirs(inbox, mode=0o700, exist_ok=True)
    ids = []
    for i, c in enumerate(commands):
        # Names sort in the order the commands were sent; Tabfolio runs them in that order.
        stem = "%019d-%03d-%s" % (time.time_ns(), i, uuid.uuid4().hex[:8])
        fd, tmp = tempfile.mkstemp(prefix=".tabfolio-", dir=inbox)
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump(c, out, ensure_ascii=False)
        os.replace(tmp, os.path.join(inbox, stem + ".json"))
        ids.append(stem)
    return ids


def wait(root, ids, timeout):
    results, end = {}, time.time() + timeout
    while len(results) < len(ids):
        for stem in ids:
            path = os.path.join(root, "done", stem + ".json")
            if stem not in results and os.path.exists(path):
                with open(path, encoding="utf-8") as f:
                    results[stem] = json.load(f)
                os.unlink(path)
        if len(results) == len(ids):
            break
        if time.time() > end:
            waiting = [s for s in ids if s not in results]
            taken = [s for s in waiting if os.path.exists(os.path.join(root, "taken", s + ".json"))]
            for stem in waiting:  # Withdraw what Tabfolio has not taken, so it cannot run later.
                try:
                    os.unlink(os.path.join(root, "inbox", stem + ".json"))
                except OSError:
                    pass
            why = (
                "Tabfolio took the command but has not answered"
                if taken
                else "Tabfolio did not pick the command up: is the browser running, with Tabfolio "
                "reloaded since the helper was installed? The command was withdrawn"
            )
            raise SystemExit(json.dumps({"ok": False, "error": why, "results": [results.get(s) for s in ids]}))
        time.sleep(0.05)
    return [results[s] for s in ids]


def page(text):
    """URL, or TITLE=URL (the title a pending tab shows until it loads)."""
    title, url = ("", text) if text.startswith(("http://", "https://")) else text.partition("=")[::2]
    if not url.startswith(("http://", "https://")):
        raise argparse.ArgumentTypeError("not a web address: " + text)
    return {"url": url, "title": title} if title else {"url": url}


def field(text):
    """KEY=VALUE; VALUE is JSON when it parses (numbers, true, lists, objects), else text."""
    key, sep, value = text.partition("=")
    if not sep or not key:
        raise argparse.ArgumentTypeError("expected KEY=VALUE: " + text)
    try:
        return key, json.loads(value)
    except ValueError:
        return key, value


def main():
    p = argparse.ArgumentParser(
        prog="tabfolio-agent",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p.add_argument("--timeout", type=float, default=120)
    p.add_argument("--no-wait", action="store_true")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("windows")
    g = sub.add_parser("group")
    where = g.add_mutually_exclusive_group()
    where.add_argument("--workspace")
    where.add_argument("--window", type=int)
    g.add_argument("--title", required=True)
    g.add_argument("--color", choices=COLORS)
    g.add_argument("--open", action="store_true", help="leave the group unfolded")
    g.add_argument("--reuse", action="append", default=[], help="an existing group title to adopt")
    g.add_argument("pages", nargs="+", type=page)
    sub.add_parser("workspaces")
    tb = sub.add_parser("tabs")
    tw = tb.add_mutually_exclusive_group()
    tw.add_argument("--workspace")
    tw.add_argument("--window", type=int)
    tb.add_argument("--query")
    d = sub.add_parser("do")
    d.add_argument("op")
    d.add_argument("fields", nargs="*", type=field, metavar="KEY=VALUE")
    r = sub.add_parser("run")
    r.add_argument("file")
    sub.add_parser("off")
    a = p.parse_args()
    root = agent_dir()

    if a.cmd == "off":
        shutil.rmtree(root, ignore_errors=True)
        print(json.dumps({"ok": True, "off": root}))
        return
    if a.cmd in ("windows", "workspaces"):
        commands = [{"op": a.cmd}]
    elif a.cmd == "tabs":
        c = {"op": "tabs"}
        for k in ("workspace", "window", "query"):
            if getattr(a, k) is not None:
                c[k] = getattr(a, k)
        commands = [c]
    elif a.cmd == "do":
        commands = [{**dict(a.fields), "op": a.op}]
    elif a.cmd == "group":
        c = {"op": "group", "title": a.title, "tabs": a.pages, "collapsed": not a.open}
        if a.workspace:
            c["workspace"] = a.workspace
        if a.window is not None:
            c["window"] = a.window
        if a.color:
            c["color"] = a.color
        if a.reuse:
            c["reuse"] = a.reuse
        commands = [c]
    else:
        text = sys.stdin.read() if a.file == "-" else open(a.file, encoding="utf-8").read()
        data = json.loads(text)
        commands = data if isinstance(data, list) else [data]
    ids = send(root, commands)
    if a.no_wait:
        print(json.dumps({"ok": True, "ids": ids}))
        return
    results = wait(root, ids, a.timeout)
    print(json.dumps(results if len(results) > 1 else results[0], ensure_ascii=False, indent=1))
    if not all(x.get("ok") for x in results):
        sys.exit(1)


if __name__ == "__main__":
    main()
