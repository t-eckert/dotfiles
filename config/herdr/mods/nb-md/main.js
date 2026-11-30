// The Notebook viewer pane. The navigator sets shared "nb.md.file", so one viewer is reused.
//   a .md file        -> the note, read-only; for collection items, a metadata card on top
//   a collection dir  -> the collection's index (Collections/<Name>, schema from +Templates)
// Wikilinks are followed in place; the header's Obsidian button opens the file there.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { theme, home, props, shared, setShared, readTextFile, writeTextFile, watchFolder, exec, notify, checking } from "herdr";
import { TASK_LINE, STATUS, taskIcon, textColor } from "./tasks.js";
import { collectionOf, loadSchema, parseFrontmatter, setField, card, control, loadItems, columns, itemTitle } from "./collection.js";

export const obsidian = (path) => exec("open", [`obsidian://open?path=${encodeURIComponent(path)}`]);

// Wikilinks become Markdown links with an nb: scheme the viewer resolves itself.
function prepare(text) {
  const body = text.replace(/^---\n[\s\S]*?\n---\n?/, "");
  return body
    .replace(/!\[\[[^\]]+\]\]/g, "") // embeds: not rendered here
    .replace(/\[\[([^\]|#]+)(#[^\]|]*)?\|([^\]]+)\]\]/g, (_m, n, _h, a) => `[${a}](nb:${encodeURIComponent(n)})`)
    .replace(/\[\[([^\]|#]+)(#[^\]|]*)?\]\]/g, (_m, n) => `[${n}](nb:${encodeURIComponent(n)})`);
}

const WIDTH = { choice: 96, stars: 86, scale: 70, toggle: 56, date: 96 };

export default class NbMd extends View {
  init(_p, cx) {
    this.root = `${home()}/Notebook`;
    const given = props()?.file;
    if (given && given !== shared("nb.md.file")) setShared("nb.md.file", given);
    this.text = null;
    this.shown = null;
    this.schemas = new Map(); // collection name -> schema | null
    this.items = null;        // index mode: [{ path, values }]
    this.sort = { key: "title", dir: 1 };
    this.filter = null;       // index mode: value of the first choice field, "" = empty
    if (checking()) return;
    cx.timer.every(15000, (cx) => this.load(cx, true));
  }

  file() { return shared("nb.md.file") ?? props()?.file ?? null; }
  isIndex(file) { return Boolean(file) && !file.endsWith(".md") && Boolean(collectionOf(`${file}/x.md`, this.root)); }

  schemaFor(name, cx) {
    if (this.schemas.has(name)) return this.schemas.get(name);
    this.schemas.set(name, undefined);
    cx.spawn(async (cx) => {
      this.schemas.set(name, await loadSchema(this.root, name).catch(() => null));
      cx.notify();
    });
    return undefined;
  }

  load(cx, quiet) {
    const file = this.file();
    if (!file) return;
    cx.spawn(async (cx) => {
      if (this.isIndex(file)) {
        const items = await loadItems(file).catch(() => null);
        if (file !== this.file()) return;
        if (quiet && JSON.stringify(items) === JSON.stringify(this.items)) return;
        this.items = items;
        this.text = null;
      } else {
        const text = await readTextFile(file).catch(() => null);
        if (file !== this.file()) return;
        if (quiet && text === this.text) return;
        this.text = text;
        this.items = null;
      }
      if (this.shown !== file) { this.filter = null; this.sort = { key: "title", dir: 1 }; }
      this.shown = file;
      cx.notify();
      this.watch(this.isIndex(file) ? file : file.slice(0, file.lastIndexOf("/")), cx);
    });
  }

  watch(dir, cx) {
    if (checking() || this.watching === dir) return;
    this.watch_handle?.cancel();
    this.watching = dir;
    cx.spawn(async (cx) => {
      while (this.watching === dir) {
        const w = watchFolder(dir);
        this.watch_handle = w;
        try { await w; } catch { this.watching = null; return; }
        if (this.watching === dir) this.load(cx, true);
      }
    });
  }

  // Writes one frontmatter field of one file, against the file as it is on disk now.
  write(path, key, value, cx) {
    cx.spawn(async (cx) => {
      try {
        const before = await readTextFile(path);
        if (before === null) throw new Error("file is gone");
        const after = setField(before, key, value);
        if (after === before) return;
        await writeTextFile(path, after, before);
        if (path === this.shown) this.text = after;
        const item = this.items?.find((i) => i.path === path);
        if (item) item.values[key] = value;
        cx.notify();
      } catch (e) {
        notify({ title: `Couldn't save ${key}`, body: String(e), level: "error" });
        this.load(cx);
      }
    });
  }

  follow(url, cx) {
    if (!url.startsWith("nb:")) { exec("open", [url]); return; }
    const name = decodeURIComponent(url.slice(3));
    cx.spawn(async () => {
      // Obsidian resolves by file name anywhere in the vault; so do we.
      const base = name.split("/").pop();
      const r = await exec("find", [this.root, "-name", `${base}.md`, "-not", "-path", "*/.*", "-print", "-quit"]).catch(() => null);
      const hit = r?.stdout.trim();
      if (hit) setShared("nb.md.file", hit);
    });
  }

  button(id, label, action, t) {
    return div().id(id).px(8).h(24).flex().items_center().rounded(6).text_size(12).text_color(t.muted)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(label);
  }

  noteBody(t, file, cx) {
    if (this.text === null) return div().text_color(t.dim).child(file ? "Loading…" : "Pick a file in the navigator");
    const coll = collectionOf(file, this.root);
    const schema = coll ? this.schemaFor(coll.name, cx) : null;
    return v_flex()
      .when(Boolean(schema), (el) => el.child(card(schema, parseFrontmatter(this.text), (key, value, cx) => this.write(file, key, value, cx), t)))
      .children(this.blocks(prepare(this.text), t));
  }

  // Markdown in runs; each task line becomes a row with its status icon. Fenced code stays whole.
  blocks(md, t) {
    const out = [], buf = [];
    let fenced = false, n = 0;
    const flush = () => {
      if (!buf.length) return;
      const text = buf.join("\n");
      buf.length = 0;
      if (text.trim()) out.push(TextView.markdown(`md-${this.shown}-${n++}`, text).selectable(true).on_link_click((url, cx) => this.follow(url, cx)));
    };
    for (const line of md.split("\n")) {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      const m = !fenced && line.match(TASK_LINE);
      if (!m) { buf.push(line); continue; }
      flush();
      const [, indent, status, text] = m;
      const depth = Math.floor(indent.replace(/\t/g, "  ").length / 2);
      out.push(h_flex().id(`task-${n}`).pl(depth * 22).py(2).gap(9).items_start()
        .child(div().id(`ti-${n}`).flex_none().mt(4).tooltip(STATUS[status]?.label ?? `[${status}]`).child(taskIcon(status, t, 17)))
        .child(div().flex_1().min_w(0).text_color(textColor(status, t))
          .child(TextView.markdown(`md-${this.shown}-${n++}`, text).text_color(textColor(status, t)).on_link_click((url, cx) => this.follow(url, cx)))));
    }
    flush();
    return out;
  }

  index(t, folder, cx) {
    const coll = collectionOf(`${folder}/x.md`, this.root);
    const schema = this.schemaFor(coll.name, cx);
    if (schema === undefined || this.items === null) return div().text_color(t.dim).child("Loading…");
    if (schema === null) return div().text_color(t.dim).child(`No template for ${coll.name} in +Templates`);
    const cols = columns(schema);
    const facet = schema.fields.find((f) => f.type === "choice");

    let rows = this.items;
    if (facet && this.filter !== null) rows = rows.filter((i) => (i.values[facet.key] ?? "") === this.filter);
    const { key, dir } = this.sort;
    const val = (i) => key === "title" ? itemTitle(i).toLowerCase() : String(i.values[key] ?? "").toLowerCase();
    rows = [...rows].sort((a, b) => {
      const x = val(a), y = val(b);
      if (!x !== !y) return x ? -1 : 1; // empties last either way
      return x < y ? -dir : x > y ? dir : itemTitle(a).localeCompare(itemTitle(b));
    });

    const pill = (id, label, on, action) => div().id(id).px(9).h(24).flex().items_center().rounded(12).text_size(12.5)
      .bg(on ? t.accent : t.hover).text_color(on ? t.accent_foreground : t.muted).cursor_pointer()
      .hover((s) => on ? s : s.text_color(t.foreground)).on_click(action).child(label);
    const counts = (v) => this.items.filter((i) => (i.values[facet.key] ?? "") === v).length;
    const width = (c) => c.type === "title" ? null : c.type === "text" ? null : WIDTH[c.type];
    const cell = (c, el) => {
      const w = width(c);
      return (w ? div().w(w).flex_none() : div().flex_1().min_w(0)).child(el);
    };

    const header = h_flex().h(30).px(8).gap(8).items_center().border_b(1).border_color(t.border).text_size(12).text_color(t.dim)
      .children(cols.map((c) => cell(c, div().id(`h-${c.key}`).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.sort = { key: c.key, dir: this.sort.key === c.key ? -this.sort.dir : 1 }; cx.notify(); })
        .child(`${c.key.replace(/_/g, " ")}${this.sort.key === c.key ? (this.sort.dir > 0 ? " ↑" : " ↓") : ""}`))));

    const row = (i) => h_flex().id(`i-${i.path}`).min_h(32).px(8).gap(8).items_center().border_b(1).border_color(t.border).text_size(13.5)
      .children(cols.map((c) => {
        if (c.type === "title") return cell(c, div().id(`o-${i.path}`).truncate().cursor_pointer().text_color(t.foreground)
          .hover((s) => s.text_color(t.accent)).on_click(() => setShared("nb.md.file", i.path)).child(itemTitle(i)));
        const v = i.values[c.key];
        // Toggles and stars edit in place; choices and dates are edited on the item's card.
        if (c.type === "toggle" || c.type === "stars") return cell(c, control(c, v, (nv, cx) => this.write(i.path, c.key, nv, cx), t, `x-${c.key}-${i.path}`));
        return cell(c, div().truncate().text_color(v ? t.muted : t.dim).child(v || "—"));
      }));

    return v_flex().gap(10)
      .when(Boolean(facet), (el) => el.child(h_flex().flex_wrap().gap(6)
        .child(pill("f-all", `All ${this.items.length}`, this.filter === null, (_e, cx) => { this.filter = null; cx.notify(); }))
        .children(facet.values.map((v) => pill(`f-${v}`, `${v} ${counts(v)}`, this.filter === v, (_e, cx) => { this.filter = v; cx.notify(); })))
        .child(pill("f-none", `no ${facet.key} ${counts("")}`, this.filter === "", (_e, cx) => { this.filter = ""; cx.notify(); }))))
      .child(v_flex().child(header).children(rows.map(row)))
      .child(div().text_size(12).text_color(t.dim).child(`${rows.length} of ${this.items.length} · schema from +Templates/${schema.template}.md`));
  }

  render(cx) {
    const t = theme();
    const file = this.file();
    if (file && file !== this.shown && file !== this.loading) { this.loading = file; this.load(cx); }
    const indexMode = this.isIndex(file);
    const coll = file ? collectionOf(indexMode ? `${file}/x.md` : file, this.root) : null;
    const base = file ? file.split("/").pop().replace(/\.md$/, "") : "";
    // Collection items carry their real title in frontmatter (11/22/63 can't be a filename).
    const name = !file ? "No file" : indexMode ? coll.name : (coll && this.text ? parseFrontmatter(this.text).title || base : base);
    const where = file ? (indexMode ? "Collections" : file.replace(`${this.root}/`, "").split("/").slice(0, -1).join(" / ")) : "";
    return v_flex().id("nb-md").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(h_flex().h(40).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(coll) && !indexMode, (el) => el.child(this.button("to-index", `‹ ${coll.name}`, () => setShared("nb.md.file", coll.folder), t)))
        .child(v_flex().flex_1().min_w(0)
          .child(div().font_semibold().text_size(13).truncate().child(name))
          .when(Boolean(where), (el) => el.child(div().text_size(11).text_color(t.dim).truncate().child(where))))
        .when(Boolean(file) && !indexMode, (el) => el.child(this.button("obsidian", "Open in Obsidian", () => obsidian(file), t))))
      .child(div().id("nb-md-body").flex_1().min_h(0).overflow_y_scrollbar().px(22).py(14).text_size(16)
        .child(indexMode ? this.index(t, file, cx) : this.noteBody(t, file, cx)));
  }
}
