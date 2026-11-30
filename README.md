# Tabfolio

A browser extension that saves windows as workspaces and reopens them without loading every tab. It runs locally, with no account or server. Supports Chrome, Brave and Safari (macOS).

## Features

- Save a window as a workspace. Its tabs are saved automatically while the pinned manager tab is open.
- Search tabs by title or domain across all workspaces, including closed ones (press `/`).
- Reopen a workspace with only the selected page loaded. The other tabs stay pending and load when you select them. **Load all now** loads them at once.
- Tabs are labelled Open, Pending or Saved.
- History of recent layouts, protected against partial saves while the browser quits.
- JSON backup and HTML bookmark export/import.

## Install

**Chrome / Brave:** open `chrome://extensions`, enable Developer mode, choose **Load unpacked** and select `extension/`.

**Safari:** run `./scripts/build-mac.sh` (requires Xcode 27) or open `safari/Tabfolio/Tabfolio.xcodeproj`, then enable Tabfolio in Safari Settings → Extensions.

The UI follows the browser language (English, Vietnamese).

## Backup

Use **Export backup → JSON** to keep a full copy outside the browser profile. Removing the extension or the profile deletes its data.

## Development

```sh
npm ci
npx playwright install chromium
npm test               # unit tests
npm run test:browser   # end-to-end tests in Chrome for Testing
npm run bench          # request, timing and memory measurement
./scripts/build-mac.sh # Safari app and WebKit check
```

CI runs the same checks on every push.
