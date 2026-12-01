# Contributing

Thanks for taking the time. Tabfolio is small on purpose: a pure model, one service
worker and one page. Changes that keep it that way are the easiest to merge.

## Setup

```sh
npm ci
npx playwright install chromium
npm run build          # dist/chromium
npm run watch          # rebuild on change
```

Load `dist/chromium` as an unpacked extension in Chrome or Brave to try your change.

## Checks

```sh
npm run lint           # ESLint + Prettier
npm run typecheck      # tsc
npm test               # unit tests (node --test, TypeScript runs directly)
npm run test:browser   # acceptance suites in Chrome for Testing
```

The acceptance suites are the contract. They assert real browser state: tab counts,
requests seen by a local fixture server, storage contents. Please add or extend a test
for any behaviour you change, and never weaken an assertion to make a run pass.

## Where things live

| Path                | What                                                                              |
| ------------------- | --------------------------------------------------------------------------------- |
| `src/model.ts`      | Pure logic: layouts, history, search, backups, window matching. No browser calls. |
| `src/background.ts` | Service worker: autosave, lazy restore, window bindings, all mutations.           |
| `src/manager/`      | The manager page: `store.ts` (signals), `live.ts`, `hover.ts`, `components/`.     |
| `src/lazy/`         | The pending-tab placeholder page.                                                 |
| `src/workona.ts`    | Workona export conversion.                                                        |
| `tests/`            | Unit tests (`*.test.mjs`) and Playwright suites (`*.cjs`).                        |

## Conventions

- TypeScript with erasable syntax only (no enums, no parameter properties), so Node can
  run the sources without a build.
- Every user-visible string goes through `t()` and exists in both `_locales/en` and
  `_locales/vi`; a unit test checks the catalogs match.
- The storage format is `tabfolio/v1`. Additive changes only; `readBackup` must keep
  accepting older files.
- Commit subjects are short and imperative; bodies say what changed and why.

## Reporting

Use the issue templates. For anything security related, see [SECURITY.md](SECURITY.md).
