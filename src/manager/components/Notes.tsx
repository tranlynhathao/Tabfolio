import { useEffect, useRef, useState } from "preact/hooks";
import { t, type Note, type NoteSection, type Space } from "../../model.ts";
import { focusItem } from "../store.ts";
import {
  addNote,
  addNoteSection,
  changeNote,
  deleteNote,
  deleteNoteSection,
  renameNoteSection,
} from "../content.ts";
import { Menu, MenuSep } from "./Menu.tsx";
import { markdown, toggleCheck, type Block, type Inline } from "../../markdown.ts";
import { EditIcon, PlusIcon, TrashIcon } from "./Icons.tsx";

const when = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

// Notes in sections. A note shows one line until opened; it saves itself while you type.
export function NotesView({ s }: { s: Space }) {
  const all = s.notes ?? [];
  const [openId, setOpenId] = useState<string | null>(focusItem.value);
  useEffect(() => {
    if (focusItem.value) {
      setOpenId(focusItem.value);
      focusItem.value = null;
    }
  }, [focusItem.value]);
  const create = async (sectionId?: string) => setOpenId(await addNote(s, sectionId));
  return (
    <div class="notes">
      <div class="view-tools">
        <button class="btn btn-primary" onClick={() => void create()}>
          <PlusIcon />
          <span>{t("newNote")}</span>
        </button>
        <button class="btn" onClick={() => void addNoteSection(s)}>
          {t("newNoteSection")}
        </button>
      </div>
      {!all.length && (
        <div class="empty">
          <p>{t("noNotes")}</p>
        </div>
      )}
      {all.map((sec) => (
        <NoteSectionView
          key={sec.id}
          s={s}
          sec={sec}
          openId={openId}
          setOpenId={setOpenId}
          create={create}
        />
      ))}
    </div>
  );
}
function NoteSectionView({
  s,
  sec,
  openId,
  setOpenId,
  create,
}: {
  s: Space;
  sec: NoteSection;
  openId: string | null;
  setOpenId: (id: string | null) => void;
  create: (sectionId?: string) => Promise<void>;
}) {
  return (
    <section class="card" aria-label={sec.title}>
      <header class="card-head">
        <h3>{sec.title}</h3>
        <span class="muted">{sec.notes.length}</span>
        <div class="card-actions">
          <button
            class="btn-icon"
            title={t("newNote")}
            aria-label={t("newNote")}
            onClick={() => void create(sec.id)}
          >
            <PlusIcon />
          </button>
          <Menu label={t("sectionActions")} buttonClass="btn-icon">
            <button role="menuitem" onClick={() => void renameNoteSection(s, sec.id)}>
              <EditIcon />
              <span>{t("renameSection")}</span>
            </button>
            <MenuSep />
            <button
              role="menuitem"
              class="danger"
              onClick={() => void deleteNoteSection(s, sec.id)}
            >
              <TrashIcon />
              <span>{t("deleteSection")}</span>
            </button>
          </Menu>
        </div>
      </header>
      <div class="card-body">
        {!sec.notes.length && <p class="hint">{t("emptySection")}</p>}
        {sec.notes.map((n) =>
          openId === n.id ? (
            <NoteEditor key={n.id} s={s} n={n} close={() => setOpenId(null)} />
          ) : (
            <button key={n.id} class="note-line" onClick={() => setOpenId(n.id)}>
              <strong>{n.title || n.body.split("\n")[0] || t("untitledNote")}</strong>
              <small>
                {(n.title ? n.body.split("\n")[0] : n.body.split("\n")[1] || "") || when(n.updated)}
              </small>
            </button>
          ),
        )}
      </div>
    </section>
  );
}
function Spans({ c }: { c: Inline[] }) {
  return (
    <>
      {c.map((x, i) =>
        x.t === "text" ? (
          x.v
        ) : x.t === "code" ? (
          <code key={i}>{x.v}</code>
        ) : x.t === "b" ? (
          <strong key={i}>
            <Spans c={x.c} />
          </strong>
        ) : x.t === "i" ? (
          <em key={i}>
            <Spans c={x.c} />
          </em>
        ) : (
          <a key={i} href={x.href} target="_blank" rel="noopener noreferrer">
            <Spans c={x.c} />
          </a>
        ),
      )}
    </>
  );
}
// A note as formatted text. Ticking a check box writes the change back to the note.
function Rendered({ blocks, tick }: { blocks: Block[]; tick: (n: number) => void }) {
  let box = -1;
  const items = (list: { c: Inline[]; check?: boolean }[]) =>
    list.map((it, i) => {
      if (it.check === undefined)
        return (
          <li key={i}>
            <Spans c={it.c} />
          </li>
        );
      const n = ++box;
      return (
        <li key={i} class="check-item">
          <input type="checkbox" checked={it.check} onChange={() => tick(n)} />
          <span class={it.check ? "is-checked" : ""}>
            <Spans c={it.c} />
          </span>
        </li>
      );
    });
  return (
    <div class="note-rendered">
      {blocks.map((b, i) =>
        b.t === "h" ? (
          b.level === 1 ? (
            <h2 key={i}>
              <Spans c={b.c} />
            </h2>
          ) : b.level === 2 ? (
            <h3 key={i}>
              <Spans c={b.c} />
            </h3>
          ) : (
            <h4 key={i}>
              <Spans c={b.c} />
            </h4>
          )
        ) : b.t === "p" ? (
          <p key={i}>
            <Spans c={b.c} />
          </p>
        ) : b.t === "ul" ? (
          <ul key={i}>{items(b.items)}</ul>
        ) : b.t === "ol" ? (
          <ol key={i}>{items(b.items)}</ol>
        ) : b.t === "quote" ? (
          <blockquote key={i}>
            <Spans c={b.c} />
          </blockquote>
        ) : b.t === "pre" ? (
          <pre key={i}>
            <code>{b.v}</code>
          </pre>
        ) : (
          <hr key={i} />
        ),
      )}
    </div>
  );
}
function NoteEditor({ s, n, close }: { s: Space; n: Note; close: () => void }) {
  const body = useRef<HTMLTextAreaElement>(null);
  // A note with text opens formatted; a new one opens for typing.
  const [editing, setEditing] = useState(!n.body.trim());
  const [full, setFull] = useState(false);
  const fit = () => {
    const el = body.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.max(120, el.scrollHeight + 2) + "px";
  };
  useEffect(() => {
    fit();
    if (editing && !n.body && !n.title) body.current?.focus();
  }, [editing]);
  return (
    <div class={"note-editor" + (full ? " is-full" : "")}>
      <input
        class="note-title"
        placeholder={t("noteTitle")}
        aria-label={t("noteTitle")}
        value={n.title}
        onInput={(e) => changeNote(s, n.id, { title: (e.target as HTMLInputElement).value })}
      />
      {editing ? (
        <textarea
          ref={body}
          class="note-body"
          placeholder={t("notePlaceholder")}
          aria-label={t("noteBody")}
          value={n.body}
          onInput={(e) => {
            fit();
            changeNote(s, n.id, { body: (e.target as HTMLTextAreaElement).value });
          }}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            if (full) setFull(false);
            else close();
          }}
        />
      ) : (
        <div
          class="note-view"
          onDblClick={() => setEditing(true)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            if (full) setFull(false);
            else close();
          }}
        >
          <Rendered
            blocks={markdown(n.body)}
            tick={(i) => changeNote(s, n.id, { body: toggleCheck(n.body, i) })}
          />
        </div>
      )}
      <div class="note-foot">
        <small class="muted">{t("savedAt", [when(n.updated)])}</small>
        <button class="btn btn-ghost" aria-pressed={!editing} onClick={() => setEditing(!editing)}>
          {t(editing ? "notePreview" : "noteEdit")}
        </button>
        <button class="btn btn-ghost" aria-pressed={full} onClick={() => setFull(!full)}>
          {t(full ? "noteExitFull" : "noteFull")}
        </button>
        <button class="btn btn-ghost danger" onClick={() => void deleteNote(s, n.id)}>
          <TrashIcon />
          <span>{t("deleteNote")}</span>
        </button>
        <button class="btn" onClick={close}>
          {t("done")}
        </button>
      </div>
    </div>
  );
}
