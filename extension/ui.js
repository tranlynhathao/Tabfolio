const {
  FORMAT,
  workspace,
  versions,
  webURL,
  bookmarkHTML,
  matchTabs,
  parseLazy,
  latestTabs,
  search,
  t,
  localize,
} = globalThis.TabfolioModel;
const api = globalThis.browser || chrome;
const home = api.runtime.getURL("workspace.html");
const lazyBase = api.runtime.getURL("lazy.html");
const $ = (id) => document.getElementById(id);
const make = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
};
let spaces = [],
  selected = location.hash.slice(1),
  mode = "tabs",
  preview = null,
  busy = false,
  query = "",
  liveTabs = [],
  paused = {},
  ownWindow = null;
localize(document);
const tabs = (n) => (n === 1 ? t("tabOne") : t("tabMany", [String(n)]));
const current = () => spaces.find((s) => s.id === selected);
const version = (s) =>
  (preview === null
    ? s.current
    : versions(s).find((v) => v.time === preview)) || s.current;
const stamp = (time) =>
  new Date(time).toLocaleString(undefined, {
    dateStyle: "short",
    timeStyle: "medium",
  });
function status(message, error = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", error);
}
async function run(fn) {
  if (busy) return;
  busy = true;
  try {
    await fn();
  } catch (e) {
    status(e.message, true);
  } finally {
    busy = false;
  }
}
async function request(op, payload = {}) {
  const result = await api.runtime.sendMessage({ op, ...payload });
  if (!result?.ok) throw Error(result?.error || t("noReply"));
  return result.value;
}
// Live state of a saved layout: the window holding the workspace's manager tab, and for each
// saved tab whether it is loaded ("open"), a placeholder ("pending") or not in the window.
function live(space, ver) {
  const anchors = liveTabs.filter(
    (t) => !t.incognito && (t.pendingUrl || t.url) === home + "#" + space.id,
  );
  const windowIds = [...new Set(anchors.map((t) => t.windowId))];
  if (windowIds.length !== 1)
    return { windowId: null, states: ver.tabs.map(() => "saved") };
  const windowId = windowIds[0];
  const tabs = liveTabs.filter((t) => t.windowId === windowId);
  const states = matchTabs(ver.tabs, tabs, lazyBase).map((t) =>
    !t
      ? "saved"
      : parseLazy(lazyBase, t.pendingUrl || t.url)
        ? "pending"
        : "open",
  );
  return { windowId, states };
}
// Badge text and the accessible label of a row, for each state.
const STATE = {
  open: ["stateOpen", "actionGoTo"],
  pending: ["statePending", "actionLoad"],
  saved: ["stateSaved", "actionOpen"],
};
const label = (state, title) => t(STATE[state][1], [title]);
let refreshTimer;
async function refreshLive() {
  try {
    liveTabs = await api.tabs.query({});
  } catch {
    liveTabs = [];
  }
  render();
}
function scheduleLive() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshLive, 120);
}
async function load() {
  const data = await api.storage.local.get(["spaces", "saveError"]);
  spaces = data.spaces || [];
  try {
    paused = (await api.storage.session.get("paused")).paused || {};
  } catch {
    paused = {};
  }
  $("storageError").textContent = data.saveError
    ? t("autosaveError", [data.saveError])
    : "";
  if (!current()) selected = spaces[0]?.id;
  await refreshLive();
}
function choose(id) {
  selected = id;
  mode = "tabs";
  preview = null;
  query = "";
  $("search").value = "";
  status("");
  render();
}
function row(title, subtitle, initial, action, label, state) {
  const button = make("button", "row");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  const details = make("span", "details");
  details.append(make("strong", "", title), make("small", "", subtitle));
  const arrow = make("span", "arrow", "↗");
  arrow.setAttribute("aria-hidden", "true");
  button.append(make("span", "monogram", initial), details);
  if (state) button.append(make("span", "badge " + state, t(STATE[state][0])));
  button.append(arrow);
  button.onclick = action;
  return button;
}
const initialOf = (host) =>
  host
    .replace(/^www\./, "")
    .slice(0, 1)
    .toUpperCase();
function renderSearch(body) {
  const results = search(spaces, query);
  const q = query.trim();
  $("name").textContent = t("searchTitle");
  $("meta").textContent = !results.length
    ? t("noResults", [q])
    : results.length === 1
      ? t("resultOne", [q])
      : t("resultMany", [String(results.length), q]);
  $("switcher").hidden = true;
  $("restore").hidden = true;
  $("loadAll").hidden = true;
  $("paused").hidden = true;
  const ver = new Map();
  for (const r of results) {
    if (!ver.has(r.space.id))
      ver.set(r.space.id, live(r.space, latestTabs(r.space)));
    const state = ver.get(r.space.id).states[r.index];
    body.append(
      row(
        r.tab.title,
        r.host + " · " + r.space.name,
        initialOf(r.host),
        () => openVersion(r.space, { time: r.time }, r.index),
        t("inWorkspace", [label(state, r.tab.title), r.space.name]),
        state,
      ),
    );
  }
}
function render() {
  const nav = $("spaces"),
    s = current(),
    body = $("content");
  nav.replaceChildren();
  for (const item of spaces) {
    const b = make("button", "space");
    b.setAttribute("aria-current", String(!query && item.id === selected));
    b.title = item.name;
    const open = live(item, item.current).windowId !== null;
    const count = make("span", "count", String(item.current.tabs.length));
    if (open) count.classList.add("live");
    b.append(
      make("span", "folder"),
      make("span", "space-name", item.name),
      count,
    );
    if (open) b.title += " · " + t("stateOpen");
    b.onclick = () => choose(item.id);
    nav.append(b);
  }
  body.replaceChildren();
  $("export").disabled = !spaces.length;
  if (query.trim()) return renderSearch(body);
  $("name").textContent = s?.name || t("library");
  $("switcher").hidden = !s;
  $("tabsBtn").setAttribute("aria-pressed", String(mode === "tabs"));
  $("historyBtn").setAttribute("aria-pressed", String(mode === "history"));
  $("paused").hidden = !s || paused[s.id] === undefined;
  if (!s) {
    $("meta").textContent = t("noWorkspaces");
    $("restore").hidden = $("loadAll").hidden = true;
    body.append(make("p", "empty", t("emptyLibrary")));
    return;
  }
  const v = version(s);
  const { windowId, states } = live(s, v);
  const count = (k) => states.filter((x) => x === k).length;
  $("meta").textContent =
    tabs(v.tabs.length) +
    " · " +
    (windowId === null
      ? t("closedSaved")
      : t("liveCounts", [String(count("open")), String(count("pending"))]) +
        (count("saved")
          ? " · " + t("notInWindow", [String(count("saved"))])
          : ""));
  const listing = mode === "history" && preview === null;
  const missing = count("saved"),
    waiting = count("pending");
  const here = windowId !== null && windowId === ownWindow;
  $("restore").hidden = listing || !v.tabs.length || (here && !missing);
  $("restore").textContent =
    windowId === null
      ? t(preview === null ? "openWorkspace" : "openSession")
      : missing
        ? t("addTabs", [tabs(missing)])
        : t("goToWindow");
  $("loadAll").hidden = listing || !v.tabs.length || !(missing || waiting);
  if (listing) {
    for (const ver of versions(s)) {
      body.append(
        row(
          stamp(ver.time),
          tabs(ver.tabs.length) +
            (ver.time === s.current.time ? " · " + t("currentSession") : ""),
          "◷",
          () => {
            preview = ver.time;
            render();
          },
          t("viewSession", [stamp(ver.time), tabs(ver.tabs.length)]),
        ),
      );
    }
    return;
  }
  if (preview !== null) {
    const b = make("button", "back", t("backToHistory", [stamp(preview)]));
    b.onclick = () => {
      preview = null;
      render();
    };
    body.append(b);
  }
  if (!v.tabs.length) {
    const d = make("div", "empty");
    d.append(make("p", "", t("noWebTabs")));
    const previous = s.recovery?.tabs.length
      ? s.recovery
      : versions(s).find((x) => x.tabs.length);
    if (previous) {
      const b = make(
        "button",
        "outline",
        t("viewVersionWith", [tabs(previous.tabs.length)]),
      );
      b.onclick = () => {
        mode = "history";
        preview = previous.time;
        render();
      };
      d.append(b);
    }
    body.append(d);
  }
  v.tabs.forEach((tab, i) => {
    const domain = new URL(tab.url).hostname;
    const subtitle = domain + (tab.pinned ? " · " + t("pinned") : "");
    body.append(
      row(
        tab.title,
        subtitle,
        initialOf(domain),
        () => openVersion(s, v, i),
        label(states[i], tab.title),
        states[i],
      ),
    );
  });
}
function describe(result, name, one) {
  if (result.focused)
    return one === undefined ? t("allPresent") : t("switchedTo", [name]);
  const parts = [];
  if (result.loaded) parts.push(t("loadedCount", [String(result.loaded)]));
  if (result.pending) parts.push(t("pendingCount", [String(result.pending)]));
  return (
    (result.added
      ? t("openedIn", [tabs(result.added), name])
      : t("updated", [name])) +
    (parts.length ? ": " + parts.join(", ") + "." : ".")
  );
}
function openVersion(s, v, one, eager = false) {
  run(async () => {
    const result = await request("restore", {
      id: s.id,
      time: v.time,
      one,
      eager,
    });
    status(describe(result, s.name, one));
  });
}
$("restore").onclick = () => {
  const s = current();
  if (s) openVersion(s, version(s));
};
$("loadAll").onclick = () => {
  const s = current();
  if (s) openVersion(s, version(s), undefined, true);
};
$("search").oninput = () => {
  query = $("search").value;
  status("");
  render();
};
$("search").onkeydown = (e) => {
  if (e.key === "Escape") {
    $("search").value = query = "";
    render();
  } else if (e.key === "Enter") {
    e.preventDefault();
    $("content").querySelector(".row")?.click();
  }
};
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName);
  if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    $("search").focus();
  }
});
$("tabsBtn").onclick = () => {
  mode = "tabs";
  preview = null;
  render();
};
$("historyBtn").onclick = () => {
  mode = "history";
  preview = null;
  render();
};
$("create").onclick = () => {
  $("spaceName").value = "";
  $("editor").showModal();
  $("spaceName").focus();
};
$("cancel").onclick = () => $("editor").close();
$("editForm").onsubmit = (e) => {
  e.preventDefault();
  const name = $("spaceName").value.trim();
  if (!name) return;
  $("editor").close();
  run(async () => {
    const r = await request("create", { name });
    selected = r.id;
    await load();
    status(t("windowSaved"));
  });
};
$("export").onclick = () => $("formats").showModal();
$("doneExport").onclick = () => $("formats").close();
function download(type) {
  const content =
    type === "json"
      ? JSON.stringify({ format: FORMAT, spaces }, null, 2)
      : bookmarkHTML(spaces);
  const url = URL.createObjectURL(
    new Blob([content], {
      type: type === "json" ? "application/json" : "text/html;charset=utf-8",
    }),
  );
  const a = make("a");
  a.href = url;
  a.download = "Tabfolio-" + new Date().toISOString().slice(0, 10) + "." + type;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  $("formats").close();
  status(t("backupCreated", [type.toUpperCase()]));
}
$("jsonExport").onclick = () => download("json");
$("htmlExport").onclick = () => download("html");
$("import").onclick = () => $("file").click();
function fromBookmarks(text) {
  const doc = new DOMParser().parseFromString(text, "text/html");
  const result = [],
    folders = new Map();
  for (const link of doc.querySelectorAll("a[href]")) {
    const url = link.getAttribute("href");
    if (!webURL(url)) continue;
    const list = link.closest("dl");
    const heading = list?.previousElementSibling;
    const name =
      heading?.tagName === "H3" ? heading.textContent.trim() : t("bookmarks");
    if (!folders.has(list)) {
      const group = workspace(name || t("bookmarks"));
      result.push(group);
      folders.set(list, group);
    }
    folders.get(list).current.tabs.push({
      url,
      title: link.textContent.trim() || new URL(url).hostname,
      pinned: false,
      active: false,
    });
  }
  if (!result.length) throw Error(t("noLinks"));
  return { format: FORMAT, spaces: result };
}
$("file").onchange = () =>
  run(async () => {
    const file = $("file").files[0];
    $("file").value = "";
    if (!file) return;
    if (file.size > 32 * 1024 * 1024) throw Error(t("fileTooLarge"));
    const raw = await file.text();
    const data = raw.trimStart().startsWith("<")
      ? fromBookmarks(raw)
      : JSON.parse(raw);
    const r = await request("import", { data });
    if (r.id) choose(r.id);
    await load();
    status(
      r.count === 1 ? t("importedOne") : t("importedMany", [String(r.count)]),
    );
  });
api.storage.onChanged.addListener((changes, area) => {
  if (
    (area === "local" && (changes.spaces || changes.saveError)) ||
    (area === "session" && changes.paused)
  )
    load().catch((e) => status(e.message, true));
});
for (const event of [
  "onCreated",
  "onRemoved",
  "onMoved",
  "onAttached",
  "onDetached",
  "onReplaced",
])
  api.tabs[event]?.addListener(scheduleLive);
api.tabs.onUpdated.addListener((id, change) => {
  if ("url" in change || "pinned" in change) scheduleLive();
});
api.tabs
  .getCurrent()
  .then((t) => {
    ownWindow = t?.windowId ?? null;
    render();
  })
  .catch(() => {});
window.addEventListener("hashchange", () => choose(location.hash.slice(1)));
load().catch((e) => status(e.message, true));
