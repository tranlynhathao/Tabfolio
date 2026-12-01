import { useState } from "preact/hooks";
import { faviconURL, hostOf, monogram } from "../../favicon.ts";

// The site's icon from the browser's cache, or the first letter of its host.
export function Favicon({ url, size = 16 }: { url: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const src = failed ? null : faviconURL(url, size * 2);
  const host = hostOf(url);
  return (
    <span class="favicon" style={{ width: size, height: size }} aria-hidden="true">
      {src ? (
        <img
          src={src}
          width={size}
          height={size}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <span class="favicon-mono">{monogram(host)}</span>
      )}
    </span>
  );
}
