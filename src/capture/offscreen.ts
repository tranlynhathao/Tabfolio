// Turns saved pages into blob: addresses for the downloads API: the service worker cannot make
// object URLs itself. Kept open while Tabfolio saves; the worker revokes each address after use.
const api: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;

api.runtime.onMessage.addListener(
  (
    m: {
      target?: string;
      op?: string;
      data?: string;
      type?: string;
      base64?: boolean;
      url?: string;
    },
    _s,
    reply,
  ) => {
    if (m?.target !== "tabfolio-offscreen") return false;
    if (m.op === "blob" && typeof m.data === "string") {
      const body = m.base64 ? Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0)) : m.data;
      const type = m.type === "text/html" ? "text/html;charset=utf-8" : (m.type ?? "");
      reply({ url: URL.createObjectURL(new Blob([body], { type })) });
    } else if (m.op === "revoke" && typeof m.url === "string") {
      URL.revokeObjectURL(m.url);
      reply({});
    } else reply({});
    return false;
  },
);
