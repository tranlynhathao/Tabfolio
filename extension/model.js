globalThis.TabfolioModel = (() => {
  const FORMAT = "tabfolio/v1";
  const HISTORY_LIMIT = 30;
  // Messages come from _locales; outside the extension (unit tests) English is used.
  const FALLBACK = {
    errName: "Name the workspace.",
    errBadSession: "The backup has an invalid session.",
    errBadTab: "The backup has an invalid tab.",
    errNotBackup: "This file is not a Tabfolio JSON backup.",
    errBadHistory: "The history is invalid.",
  };
  function t(key, subs) {
    const i18n = (globalThis.browser || globalThis.chrome)?.i18n;
    return i18n?.getMessage?.(key, subs) || FALLBACK[key] || key;
  }
  // Fill elements marked data-i18n (text) and data-i18n-<attribute> from the catalog.
  function localize(root) {
    for (const el of root.querySelectorAll("*")) {
      for (const { name, value } of [...el.attributes]) {
        if (name === "data-i18n") el.textContent = t(value);
        else if (name.startsWith("data-i18n-"))
          el.setAttribute(name.slice(10), t(value));
      }
    }
    const lang = (
      globalThis.browser || globalThis.chrome
    )?.i18n?.getUILanguage?.();
    if (lang && root.documentElement) root.documentElement.lang = lang;
  }
  function webURL(value) {
    if (typeof value !== "string") return false;
    try {
      const u = new URL(value);
      return (
        ["http:", "https:"].includes(u.protocol) && !u.username && !u.password
      );
    } catch {
      return false;
    }
  }
  // A pending tab shows lazy.html#u=<url>&t=<title> until the user selects it.
  // The real URL and title live in the hash, so saves never contain the placeholder.
  function lazyURL(base, tab) {
    return base + "#" + new URLSearchParams({ u: tab.url, t: tab.title || "" });
  }
  function parseLazy(base, value) {
    if (!base || typeof value !== "string" || !value.startsWith(base + "#"))
      return null;
    const q = new URLSearchParams(value.slice(base.length + 1));
    const url = q.get("u");
    if (!webURL(url)) return null;
    return { url, title: q.get("t") || new URL(url).hostname };
  }
  const realURL = (tab, base) => {
    const url = tab.pendingUrl || tab.url || "";
    return parseLazy(base, url)?.url || url;
  };
  function entry(tab, base) {
    const lazy = parseLazy(base, tab.pendingUrl || tab.url);
    const url = lazy ? lazy.url : tab.pendingUrl || tab.url;
    if (!webURL(url) || tab.incognito) return null;
    const address = new URL(url);
    if (
      address.hostname === "workona.com" &&
      /^\/\d+(?:\/|$)/.test(address.pathname)
    )
      return null;
    return {
      url,
      title: lazy ? lazy.title : tab.title || address.hostname,
      pinned: !!tab.pinned,
      active: !!tab.active,
    };
  }
  function snapshot(tabs, time = Date.now()) {
    return { time, tabs };
  }
  function workspace(name, tabs = []) {
    const title = typeof name === "string" ? name.trim().slice(0, 100) : "";
    if (!title) throw Error(t("errName"));
    return {
      id: crypto.randomUUID(),
      name: title,
      current: snapshot(tabs),
      history: [],
      recovery: null,
    };
  }
  const layout = (tabs) => JSON.stringify(tabs.map((t) => [t.url, t.pinned]));
  const tabValues = (tabs) =>
    tabs.map((t) => [t.url, t.title, t.pinned, t.active]);
  function backupSignature(s) {
    const past = (v) => v && [v.time, tabValues(v.tabs)];
    return JSON.stringify([
      s.name,
      tabValues(s.current.tabs),
      s.history.map(past),
      past(s.recovery),
    ]);
  }
  function record(space, tabs) {
    const old = space.current;
    // The manager can be the active tab. Retain the last selected web page.
    if (!tabs.some((t) => t.active)) {
      const prior = old.tabs.findIndex((t) => t.active);
      const match =
        tabs[prior]?.url === old.tabs[prior]?.url
          ? tabs[prior]
          : tabs.find((t) => t.url === old.tabs[prior]?.url);
      if (match) match.active = true;
    }
    if (JSON.stringify(tabValues(old.tabs)) === JSON.stringify(tabValues(tabs)))
      return false;
    if (old.tabs.length && layout(old.tabs) !== layout(tabs)) {
      space.history = [old, ...space.history].slice(0, HISTORY_LIMIT);
      // Preserve the start of a burst of tab closures even if it exceeds the history limit.
      if (
        tabs.length < old.tabs.length &&
        (!space.recovery || old.tabs.length >= space.recovery.tabs.length)
      )
        space.recovery = old;
    }
    space.current = snapshot(tabs, Math.max(Date.now(), old.time + 1));
    return true;
  }
  function versions(space) {
    const versions = [space.current, ...space.history, space.recovery].filter(
      Boolean,
    );
    return versions.filter(
      (v, i) =>
        versions.findIndex(
          (s) => s.time === v.time && layout(s.tabs) === layout(v.tabs),
        ) === i,
    );
  }
  // Match each occurrence separately; two intentionally identical tabs are valid.
  // A pending tab counts as its real URL.
  function matchTabs(saved, live, base) {
    const available = new Map();
    for (const t of live) {
      const url = realURL(t, base);
      if (!available.has(url)) available.set(url, []);
      available.get(url).push(t);
    }
    return saved.map((t) => available.get(t.url)?.shift() || null);
  }
  // The newest layout that has tabs: the current one, or the last before an emptying.
  const latestTabs = (space) =>
    space.current.tabs.length
      ? space.current
      : versions(space).find((v) => v.tabs.length) || space.current;
  const fold = (text) =>
    text
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase();
  // Every word must occur in the title, the host or the workspace name, ignoring case and accents.
  function search(spaces, query, limit = 60) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const found = [];
    spaces.forEach((space, order) => {
      const ver = latestTabs(space);
      ver.tabs.forEach((tab, index) => {
        const host = new URL(tab.url).hostname.replace(/^www\./, "");
        const title = fold(tab.title),
          domain = fold(host),
          name = fold(space.name);
        if (
          !words.every(
            (w) => title.includes(w) || domain.includes(w) || name.includes(w),
          )
        )
          return;
        // Rank title and host hits above matches that only come from the workspace name.
        const score = words.reduce(
          (n, w) =>
            n +
            (domain.startsWith(w) ||
            new RegExp(
              "(^|[^a-z0-9])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            ).test(title)
              ? 3
              : title.includes(w) || domain.includes(w)
                ? 2
                : 0),
          0,
        );
        found.push({ space, time: ver.time, index, tab, host, score, order });
      });
    });
    found.sort(
      (a, b) => b.score - a.score || a.order - b.order || a.index - b.index,
    );
    return found.slice(0, limit);
  }
  function readSnapshot(v) {
    if (
      !v ||
      !Number.isSafeInteger(v.time) ||
      v.time < 0 ||
      v.time > 8640000000000000 ||
      !Array.isArray(v.tabs)
    )
      throw Error(t("errBadSession"));
    const tabs = v.tabs.map((t) => {
      if (!t || !webURL(t.url) || typeof t.title !== "string")
        throw Error(t("errBadTab"));
      return {
        url: t.url,
        title: t.title,
        pinned: !!t.pinned,
        active: !!t.active,
      };
    });
    return snapshot(tabs, v.time);
  }
  function readBackup(data) {
    if (data?.format !== FORMAT || !Array.isArray(data.spaces))
      throw Error(t("errNotBackup"));
    return data.spaces.map((s) => {
      const out = workspace(s.name);
      if (!Array.isArray(s.history)) throw Error(t("errBadHistory"));
      return {
        ...out,
        current: readSnapshot(s.current),
        history: s.history.slice(0, HISTORY_LIMIT).map(readSnapshot),
        recovery: s.recovery ? readSnapshot(s.recovery) : null,
      };
    });
  }
  function bookmarkHTML(spaces) {
    const esc = (s) =>
      s.replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c],
      );
    const groups = spaces.map((s) => {
      const tabs = s.current.tabs.length
        ? s.current.tabs
        : versions(s).find((v) => v.tabs.length)?.tabs || [];
      return (
        "<DT><H3>" +
        esc(s.name) +
        "</H3>\n<DL><p>\n" +
        tabs
          .map(
            (t) => '<DT><A HREF="' + esc(t.url) + '">' + esc(t.title) + "</A>",
          )
          .join("\n") +
        "\n</DL><p>"
      );
    });
    return (
      '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<meta charset="utf-8"><title>Tabfolio</title>\n<DL><p>\n' +
      groups.join("\n") +
      "\n</DL><p>\n"
    );
  }

  return {
    FORMAT,
    t,
    localize,
    webURL,
    entry,
    lazyURL,
    parseLazy,
    realURL,
    latestTabs,
    search,
    snapshot,
    workspace,
    record,
    versions,
    matchTabs,
    readBackup,
    bookmarkHTML,
    backupSignature,
  };
})();
