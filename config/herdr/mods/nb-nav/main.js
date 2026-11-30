// The Notebook navigator, in two copies stacked in the sidebar:
//   props.view "recent": quick links to recently modified notes (from syncshot's commits)
//   props.view "tree":   every Markdown file from the Notebook root, as a folder tree
// Click opens a read-only pane (nb-md); Cmd-click opens Obsidian.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, home, exec, run, panes, focused, props, shared, setShared, watchFolder, checking } from "herdr";

// Log is left out: the log panel and calendar already cover it.
const RECENT = `git log -n 200 --name-only --format= -- '*.md' ':(exclude)Log' ':(exclude).*' | awk '!seen[$0]++' | while IFS= read -r f; do [ -f "$f" ] && printf '%s\\n' "$f"; done | head -15`;
const ALL = `find . -name '*.md' -not -path '*/.*' -not -path './+Templates/*' | sed 's|^\\./||'`;
const DATED = /^\d{4}-\d{2}-\d{2}/;

const base = (p) => p.split("/").pop().replace(/\.md$/, "");

export function openNote(path, event) {
  if (event?.modifiers?.platform) { exec("open", [`obsidian://open?path=${encodeURIComponent(path)}`]); return; }
  setShared("nb.md.file", path);
  // Reuse a viewer already in the shown tab; otherwise split one in beside the terminal.
  const tab = focused()?.tab;
  if (panes().some((p) => p.mod === "nb-md" && p.tab === tab)) return;
  run("pane.split", { direction: "right", mod: "nb-md", props: { file: path } });
}

// Folders first, then files; dated files (logs, workout logs) newest first.
function order(a, b) {
  if (a.dir !== b.dir) return a.dir ? -1 : 1;
  if (!a.dir && DATED.test(a.name) && DATED.test(b.name)) return b.name.localeCompare(a.name);
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

export default class NbNav extends View {
  init(p, cx) {
    this.root = `${home()}/Notebook`;
    this.view = (props()?.view ?? p?.view) === "recent" ? "recent" : "tree";
    this.recent = [];
    this.children = new Map(); // folder path ("" = root) -> [{name, path, dir}]
    try { this.open = new Set(JSON.parse(localStorage.getItem("open") ?? "[]")); } catch { this.open = new Set(); }
    this.refresh(cx);
    if (checking()) return;
    cx.timer.every(30000, (cx) => this.refresh(cx));
    // Recursive watch; syncshot touches .git every few seconds, so refresh at most every 5 s.
    cx.spawn(async (cx) => {
      for (;;) {
        try { await watchFolder(this.root); } catch { return; }
        const now = Date.now();
        if (now - (this.last ?? 0) > 5000) { this.last = now; this.refresh(cx); }
      }
    });
  }

  refresh(cx) {
    const cwd = this.root;
    cx.spawn(async (cx) => {
      if (this.view === "recent") {
        const r = await exec("sh", ["-c", RECENT], { cwd }).catch(() => null);
        if (r?.code !== 0) return;
        this.recent = r.stdout.split("\n").filter(Boolean).map((f) => ({ path: `${cwd}/${f}`, name: base(f), where: f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "" }));
      } else {
        const r = await exec("sh", ["-c", ALL], { cwd }).catch(() => null);
        if (r?.code !== 0) return;
        const children = new Map([["", []]]);
        const add = (parent, entry) => { if (!children.has(parent)) children.set(parent, []); children.get(parent).push(entry); };
        for (const f of r.stdout.split("\n").filter(Boolean)) {
          const parts = f.split("/");
          for (let i = 0; i < parts.length - 1; i++) {
            const path = parts.slice(0, i + 1).join("/");
            if (!children.has(path)) { children.set(path, []); add(parts.slice(0, i).join("/"), { name: parts[i], path, dir: true }); }
          }
          add(parts.slice(0, -1).join("/"), { name: base(f), path: f, dir: false });
        }
        for (const list of children.values()) list.sort(order);
        this.children = children;
      }
      cx.notify();
    });
  }

  toggle(path, cx) {
    this.open.has(path) ? this.open.delete(path) : this.open.add(path);
    try { localStorage.setItem("open", JSON.stringify([...this.open])); } catch {}
    cx.notify();
  }

  count(path) {
    let n = 0;
    for (const e of this.children.get(path) ?? []) n += e.dir ? this.count(e.path) : 1;
    return n;
  }

  rows(folder, depth, out, t, current) {
    for (const e of this.children.get(folder) ?? []) {
      const full = `${this.root}/${e.path}`;
      if (e.dir) {
        const isOpen = this.open.has(e.path);
        out.push(h_flex().id(`d-${e.path}`).h(24).flex_none().pl(6 + depth * 14).pr(8).gap(5).items_center().rounded(6)
          .cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.toggle(e.path, cx))
          .child(div().w(10).flex_none().text_size(10).text_color(t.dim).child(isOpen ? "▾" : "▸"))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(e.name))
          // A collection (a folder directly under Collections/) opens as an index in the viewer.
          .when(folder === "Collections", (el) => el.child(div().id(`ix-${e.path}`).flex_none().px(5).h(18).flex().items_center().rounded(4)
            .text_size(10.5).text_color(t.accent).border_1().border_color(t.border).cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click((ev, cx) => { cx.stop_propagation(); openNote(full, ev); }).child("Index")))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(String(this.count(e.path)))));
        if (isOpen) this.rows(e.path, depth + 1, out, t, current);
      } else {
        const sel = current === full;
        out.push(h_flex().id(`f-${e.path}`).h(24).flex_none().pl(21 + depth * 14).pr(8).items_center().rounded(6)
          .cursor_pointer().bg(sel ? t.selected : t.chrome).hover((s) => s.bg(t.hover))
          .on_click((ev) => openNote(full, ev))
          .child(div().flex_1().min_w(0).truncate().text_color(sel ? t.foreground : t.muted).child(e.name)));
      }
    }
    return out;
  }

  render() {
    const t = theme();
    const current = shared("nb.md.file");
    const title = div().px(10).pt(10).pb(4).text_size(11).font_semibold().text_color(t.dim);

    if (this.view === "recent") {
      return v_flex().id("nb-recent").size_full().min_h(0).bg(t.chrome).text_size(13)
        .child(title.child("RECENTLY MODIFIED"))
        .child(v_flex().id("nb-recent-body").flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(6)
          .children(this.recent.map((f) => h_flex().id(`r-${f.path}`).h(26).flex_none().px(8).gap(6).items_center().rounded(6)
            .cursor_pointer().bg(current === f.path ? t.selected : t.chrome).hover((s) => s.bg(t.hover))
            .on_click((ev) => openNote(f.path, ev))
            .child(div().flex_1().min_w(0).truncate().text_color(current === f.path ? t.foreground : t.muted).child(f.name))
            .when(Boolean(f.where), (el) => el.child(div().flex_none().max_w(90).truncate().text_size(11).text_color(t.dim).child(f.where.split("/").pop()))))));
    }

    return v_flex().id("nb-tree").size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(title.child("NOTEBOOK"))
      .child(v_flex().id("nb-tree-body").flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(10)
        .children(this.rows("", 0, [], t, current)));
  }
}
