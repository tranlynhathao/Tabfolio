// README screenshots from a disposable Chrome for Testing profile: a demo library with two
// open windows and a few saved workspaces, in light and dark, plus the hover preview.
//   npm run screenshots            → docs/screenshots/*.png (1280×800)
const path = require("node:path"),
  fs = require("node:fs/promises");
const H = require("../tests/harness.cjs");

const extension = path.resolve(__dirname, "../dist/chromium");
const out = path.resolve(__dirname, "../docs/screenshots");
const tab = (url, title) => ({ url, title, pinned: false, active: false });
const daysAgo = (n) => Date.now() - n * 864e5;
const space = (name, color, tabs, age) => ({
  name,
  color,
  current: { time: daysAgo(age), tabs },
  history: [],
  recovery: null,
});
const library = {
  format: "tabfolio/v1",
  spaces: [
    space(
      "Reading list",
      "orange",
      [
        tab("https://arxiv.org/abs/1706.03762", "Attention Is All You Need"),
        tab("https://arxiv.org/abs/2005.14165", "Language Models are Few-Shot Learners"),
        tab("https://distill.pub/2017/feature-visualization/", "Feature Visualization — Distill"),
        tab("https://www.deeplearningbook.org/", "Deep Learning (Goodfellow, Bengio, Courville)"),
        tab(
          "https://karpathy.github.io/2015/05/21/rnn-effectiveness/",
          "The Unreasonable Effectiveness of Recurrent Neural Networks",
        ),
        tab("https://jalammar.github.io/illustrated-transformer/", "The Illustrated Transformer"),
        tab("https://paperswithcode.com/sota", "Browse the State-of-the-Art — Papers With Code"),
      ],
      2,
    ),
    space(
      "Conference 2027",
      "purple",
      [
        tab(
          "https://openreview.net/group?id=ICLR.cc/2027/Conference",
          "ICLR 2027 Conference — OpenReview",
        ),
        tab("https://neurips.cc/Conferences/2026/CallForPapers", "NeurIPS 2026 Call for Papers"),
        tab("https://www.overleaf.com/project", "Overleaf — paper draft"),
        tab("https://docs.google.com/spreadsheets/", "Experiments tracker — Google Sheets"),
        tab("https://wandb.ai/home", "Weights & Biases"),
        tab("https://github.com/google-research/tuning_playbook", "Deep Learning Tuning Playbook"),
      ],
      5,
    ),
    space(
      "Tabfolio",
      "teal",
      [
        tab("https://github.com/tranlynhathao/Tabfolio", "tranlynhathao/Tabfolio"),
        tab(
          "https://developer.chrome.com/docs/extensions/reference/api/tabs",
          "chrome.tabs — Chrome for Developers",
        ),
        tab("https://preactjs.com/guide/v10/signals/", "Signals — Preact"),
        tab("https://esbuild.github.io/api/", "esbuild — API"),
        tab("https://playwright.dev/docs/chrome-extensions", "Chrome extensions — Playwright"),
      ],
      0,
    ),
    space(
      "Apartment hunt",
      "green",
      [
        tab("https://www.google.com/maps", "Google Maps"),
        tab("https://docs.google.com/document/", "Checklist — Google Docs"),
        tab("https://www.numbeo.com/cost-of-living/", "Cost of Living — Numbeo"),
      ],
      12,
    ),
  ],
};
// Pages for the two open windows come from the local fixture server; their hosts are
// descriptive and the favicon cache is empty, so monograms show.
const thesis = [
  ["thesis-draft", "/chapter-3", "Chapter 3 — Method (draft)"],
  ["figures", "/segmentation", "Figure 4: segmentation results"],
  ["dataset", "/splits", "Dataset splits and preprocessing"],
  ["related-work", "/notes", "Related work notes"],
  ["supervisor", "/meeting-12", "Meeting 12 — feedback"],
];
const side = [
  ["issue-tracker", "/open", "Open issues"],
  ["ci", "/runs/482", "CI run #482"],
  ["api-docs", "/reference", "API reference"],
];

(async () => {
  const server = await H.startServer();
  const profile = await H.profileDir("shots");
  let run;
  try {
    run = await H.launch(profile, extension);
    const { context, worker, base } = run;
    const saved = () =>
      worker.evaluate(async () => (await chrome.storage.local.get("spaces")).spaces || []);
    // The initial blank window would show as an empty window in the sidebar.
    await Promise.all(context.pages().map((p) => p.close()));
    const urls = (pages) => pages.map(([h, p, t]) => server.url(h, p, t));
    const winT = await H.openWindow(worker, urls(thesis));
    const uiT = await H.manager(context, worker, base, winT);
    await H.saveWindow(uiT, "Thesis", thesis.length, saved);
    const winS = await H.openWindow(worker, urls(side));
    const ui = await H.manager(context, worker, base, winS);
    await H.saveWindow(ui, "Side project", side.length, saved);
    await ui.locator("#file").setInputFiles({
      name: "library.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(library)),
    });
    await H.until(async () => (await saved()).length === 6, "library imported");
    await ui.setViewportSize({ width: 1280, height: 800 });
    const shot = async (name, scheme) => {
      await ui.emulateMedia({ colorScheme: scheme });
      await H.wait(300);
      await ui.screenshot({ path: path.join(out, name + ".png") });
    };
    await ui.getByRole("button", { name: /Reading list/ }).click();
    await ui.locator("#content .row").nth(6).waitFor();
    await ui.mouse.move(640, 760);
    await shot("manager-light", "light");
    await shot("manager-dark", "dark");
    await ui.getByRole("button", { name: /Conference 2027/ }).hover();
    await ui.locator(".preview .prow").nth(5).waitFor();
    await shot("preview-dark", "dark");
    await ui.mouse.move(900, 700);
    await ui.locator(".preview").waitFor({ state: "hidden" });
    await ui.getByRole("button", { name: /Thesis/ }).click();
    await ui.locator("#content .row").nth(4).waitFor();
    await shot("open-window-light", "light");
    console.log("wrote", (await fs.readdir(out)).join(", "));
  } finally {
    if (run) await run.context.close().catch(() => {});
    await server.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
