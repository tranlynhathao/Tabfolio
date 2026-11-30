importScripts("model.js");
const {
  entry,
  workspace,
  record,
  versions,
  readBackup,
  matchTabs,
  backupSignature,
  lazyURL,
  parseLazy,
  latestTabs,
  t,
} = globalThis.TabfolioModel;
const api = globalThis.browser || chrome;
const home = api.runtime.getURL("workspace.html");
const lazyBase = api.runtime.getURL("lazy.html");
const toEntry = (t) => entry(t, lazyBase);
const originTab = new Map();
const urlOf = (t) => t.pendingUrl || t.url || "";
const isHome = (t) => urlOf(t).split("#")[0] === home;
const anchored = (t) => isHome(t) && urlOf(t).includes("#");
const isPending = (t) => !!parseLazy(lazyBase, urlOf(t));
// Which window each workspace was last saved from, for this browser session. A manager tab
// dragged into another window must not make that window's tabs overwrite the workspace.
const memoryBound = {};
async function sessionGet(key) {
  try {
    return (await api.storage.session.get(key))[key] || {};
  } catch {
    return key === "bound" ? memoryBound : {};
  }
}
async function sessionSet(key, value) {
  try {
    await api.storage.session.set({ [key]: value });
  } catch {
    /* No session storage: the in-memory map is used. */
  }
}
async function bind(id, windowId) {
  const bound = await sessionGet("bound");
  const paused = await sessionGet("paused");
  bound[id] = windowId;
  delete paused[id];
  await sessionSet("bound", bound);
  await sessionSet("paused", paused);
}
const alive = (windowId) =>
  api.windows.get(windowId).then(
    () => true,
    () => false,
  );
const getSpaces = async () =>
  (await api.storage.local.get("spaces")).spaces || [];
const save = (spaces) => api.storage.local.set({ spaces, saveError: "" });
const windowTabs = (windowId) => api.tabs.query({ windowId });
let tail = Promise.resolve();
function serial(fn) {
  const work = tail.then(fn);
  tail = work.catch((e) => console.warn("Tabfolio:", e.message));
  return work;
}
async function bindings(id) {
  const anchors = (await api.tabs.query({})).filter(
    (t) => !t.incognito && urlOf(t) === home + "#" + id,
  );
  return [...new Set(anchors.map((t) => t.windowId))];
}
// Browser shutdown can deliver tab updates while only a fraction of the closing
// window is still queryable. Commit removals only after the window settles.
const pendingRemoval = new Map();
const closingWindows = new Set();
function cancelRemoval(id) {
  const job = pendingRemoval.get(id);
  if (job) clearTimeout(job.timer);
  pendingRemoval.delete(id);
}
function closing(id) {
  closingWindows.add(id);
  originTab.delete(id);
  cancelRemoval(id);
}
async function capture(windowId, confirmedLayout) {
  if (closingWindows.has(windowId)) return;
  let tabs;
  try {
    tabs = await windowTabs(windowId);
  } catch {
    return;
  } // Closed during a browser event.
  const markers = tabs.filter(anchored);
  if (markers.length !== 1 || tabs.some((t) => t.incognito)) return;
  const id = urlOf(markers[0]).slice(home.length + 1);
  const spaces = await getSpaces();
  const space = spaces.find((s) => s.id === id);
  if (!space || (await bindings(id)).length !== 1) return;
  const bound = (await sessionGet("bound"))[id];
  if (bound !== undefined && bound !== windowId && (await alive(bound))) {
    const paused = await sessionGet("paused");
    if (paused[id] !== windowId) {
      paused[id] = windowId;
      await sessionSet("paused", paused);
    }
    return;
  }
  if (bound !== windowId || (await sessionGet("paused"))[id] !== undefined)
    await bind(id, windowId);
  const next = tabs.map(toEntry).filter(Boolean);
  const layout = JSON.stringify(next.map((t) => [t.url, t.pinned]));
  if (next.length < space.current.tabs.length && confirmedLayout !== layout) {
    if (pendingRemoval.get(windowId)?.layout !== layout) {
      cancelRemoval(windowId);
      const timer = setTimeout(() => {
        pendingRemoval.delete(windowId);
        serial(() => capture(windowId, layout)).catch(reportSaveError);
      }, 1250);
      pendingRemoval.set(windowId, { layout, timer });
    }
    return;
  }
  cancelRemoval(windowId);
  if (!closingWindows.has(windowId) && record(space, next)) await save(spaces);
}
// Coalesce bursts while retaining one writer, including events arriving during a capture.
const waiting = new Set();
async function reportSaveError(e) {
  try {
    await api.storage.local.set({ saveError: e.message });
  } catch {
    /* Storage unavailable. */
  }
}
function changed(id) {
  if (!Number.isInteger(id) || id < 0 || waiting.has(id)) return;
  waiting.add(id);
  serial(async () => {
    waiting.delete(id);
    await capture(id);
  }).catch(reportSaveError);
}
api.tabs.onCreated.addListener((t) => changed(t.windowId));
api.tabs.onUpdated.addListener((id, change, t) => {
  if (
    "url" in change ||
    "title" in change ||
    "pinned" in change ||
    change.status === "complete"
  )
    changed(t.windowId);
});
api.tabs.onActivated.addListener((e) => changed(e.windowId));
api.tabs.onMoved.addListener((id, e) => changed(e.windowId));
api.tabs.onDetached.addListener((id, e) => changed(e.oldWindowId));
api.tabs.onAttached.addListener((id, e) => changed(e.newWindowId));
api.tabs.onRemoved.addListener((id, e) => {
  if (e.isWindowClosing) closing(e.windowId);
  else changed(e.windowId);
});
api.windows.onRemoved.addListener(closing);
api.windows.onCreated.addListener((w) => {
  closingWindows.delete(w.id);
});
api.runtime.onStartup.addListener(() => {
  api.windows
    .getAll()
    .then((ws) =>
      ws
        .filter((w) => !w.incognito && w.type === "normal")
        .forEach((w) => changed(w.id)),
    );
});
api.action.onClicked.addListener((tab) => {
  if (tab.incognito) return;
  if (toEntry(tab)) originTab.set(tab.windowId, tab.id);
  serial(async () => {
    const manager = (await windowTabs(tab.windowId)).find(isHome);
    if (manager) await api.tabs.update(manager.id, { active: true });
    else await api.tabs.create({ windowId: tab.windowId, url: home });
  });
});
async function anchor(windowId, id) {
  const tabs = await windowTabs(windowId);
  if (tabs.some(anchored)) throw Error(t("errWindowBound"));
  const manager = tabs.find(isHome);
  const args = { url: home + "#" + id, pinned: true, active: true };
  if (manager) await api.tabs.update(manager.id, args);
  else await api.tabs.create({ ...args, windowId });
  await bind(id, windowId);
}
// Open a saved layout. Only the selected page loads; the others become pending tabs that load
// when the user selects them, unless `eager` asks for every page now. Tabs already in the
// window are reused, never duplicated, and loaded pages are never reloaded.
async function restore(space, ver, { one, eager = false, whole = false }) {
  const windows = await bindings(space.id);
  if (windows.length > 1) throw Error(t("errTwoWindows"));
  const selected = one !== undefined ? [ver.tabs[one]] : ver.tabs;
  if (!selected.length || !selected[0]) throw Error(t("errNoTabs"));
  if (one !== undefined && !windows.length && !whole) {
    await api.windows.create({ url: selected[0].url });
    return { added: 1, loaded: 1, pending: 0, focused: false };
  }
  let windowId = windows[0];
  const fresh = windowId === undefined;
  if (fresh) {
    const w = await api.windows.create({ url: home + "#" + space.id });
    windowId = w.id;
    const marker = (await windowTabs(windowId)).find(isHome);
    if (marker) await api.tabs.update(marker.id, { pinned: true });
    await bind(space.id, windowId);
  }
  const saved = ver.tabs.findIndex((t) => t.active);
  const activeIndex = one ?? (saved < 0 ? 0 : saved);
  if (fresh) {
    // Show the selected page first so it loads as the foreground tab, then insert the others
    // around it. The window holds only the pinned manager tab, at index 0.
    const first = ver.tabs[activeIndex];
    await api.tabs.create({
      windowId,
      url: first.url,
      pinned: first.pinned,
      active: true,
    });
    await api.windows.update(windowId, { focused: true });
    // Calls are issued in order, so the tabs keep the saved order.
    const created = await Promise.all(
      ver.tabs.map((t, i) =>
        i === activeIndex
          ? null
          : api.tabs.create({
              windowId,
              url: eager ? t.url : lazyURL(lazyBase, t),
              pinned: t.pinned,
              active: false,
              ...(i < activeIndex ? { index: 1 + i } : {}),
            }),
      ),
    );
    const others = created.filter(Boolean).length;
    return {
      added: others + 1,
      loaded: eager ? others + 1 : 1,
      pending: eager ? 0 : others,
      focused: false,
    };
  }
  const existing = await windowTabs(windowId);
  const matches = matchTabs(ver.tabs, existing, lazyBase);
  const targets = one !== undefined ? [one] : ver.tabs.map((t, i) => i);
  let added = 0,
    loaded = 0,
    pending = 0;
  for (const i of targets) {
    const t = ver.tabs[i];
    const real = eager || i === activeIndex;
    if (matches[i]) {
      if (eager && isPending(matches[i])) {
        await api.tabs.update(matches[i].id, { url: t.url });
        loaded++;
      }
      continue;
    }
    const options = {
      windowId,
      url: real ? t.url : lazyURL(lazyBase, t),
      pinned: t.pinned,
      active: false,
    };
    const next = matches.slice(i + 1).find(Boolean);
    if (next) options.index = (await api.tabs.get(next.id)).index;
    matches[i] = await api.tabs.create(options);
    added++;
    if (real) loaded++;
    else pending++;
  }
  // A pending tab loads itself once it becomes the selected tab.
  const active = matches[activeIndex] || matches.find(Boolean);
  if (active) await api.tabs.update(active.id, { active: true });
  await api.windows.update(windowId, { focused: true });
  return { added, loaded, pending, focused: !added && !loaded };
}
async function handle(m, sender) {
  if (!sender.tab || sender.tab.incognito || !isHome({ url: sender.url }))
    throw Error(t("errNormalWindow"));
  const windowId = sender.tab.windowId;
  const spaces = await getSpaces();
  if (m.op === "create") {
    const tabs = await windowTabs(windowId);
    if (tabs.some(anchored)) throw Error(t("errWindowSaved"));
    const web = tabs.filter((t) => toEntry(t));
    const chosen =
      web.find((t) => t.active) ||
      web.find((t) => t.id === originTab.get(windowId)) ||
      web.reduce(
        (last, t) =>
          !last || (t.lastAccessed || 0) > (last.lastAccessed || 0) ? t : last,
        null,
      );
    const s = workspace(
      m.name,
      web.map((t) => ({ ...toEntry(t), active: t.id === chosen?.id })),
    );
    await save([...spaces, s]);
    await anchor(windowId, s.id);
    return { id: s.id };
  }
  if (m.op === "import") {
    const incoming = readBackup(m.data);
    // Remap imported IDs, including for backups from another browser. Never bind or replace a live window.
    const keys = new Set(spaces.map(backupSignature));
    const additions = incoming.filter((s) => {
      const k = backupSignature(s);
      if (keys.has(k)) return false;
      keys.add(k);
      return true;
    });
    if (additions.length) await save([...spaces, ...additions]);
    return { count: additions.length, id: additions[0]?.id };
  }
  const space = spaces.find((s) => s.id === m.id);
  if (!space) throw Error(t("errMissing"));
  if (m.op === "restore") {
    const ver = versions(space).find((v) => v.time === m.time);
    if (!ver) throw Error(t("errChanged"));
    if (m.one !== undefined && (!Number.isInteger(m.one) || !ver.tabs[m.one]))
      throw Error(t("errTabChanged"));
    // One page of the workspace's latest layout opens the whole workspace, pending except that page.
    const whole = m.one === undefined || ver.time === latestTabs(space).time;
    // Keep the requested version available during partial restore or browser interruption.
    if (whole && ver.tabs.length && space.recovery?.time !== ver.time) {
      const copy = {
        ...space,
        history: [
          ver,
          ...space.history.filter((v) => v.time !== ver.time),
        ].slice(0, 30),
      };
      await save(spaces.map((s) => (s.id === space.id ? copy : s)));
    }
    return restore(space, ver, { one: m.one, eager: m.eager === true, whole });
  }
  throw Error(t("errBadAction"));
}
api.runtime.onMessage.addListener((m, sender, reply) => {
  serial(() => handle(m, sender)).then(
    (value) => reply({ ok: true, value }),
    (e) => reply({ ok: false, error: e.message }),
  );
  return true;
});
