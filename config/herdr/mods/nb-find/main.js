// Notebook file finder: a popup over everything (cmd-k) that fuzzy-searches every
// Markdown file in the Notebook. Enter opens it in the viewer pane (nb-md); Cmd-Enter
// opens it in Obsidian; Esc closes. With nothing typed it lists recently modified notes.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, home, exec, run, panes, focused, props, setShared, closeOverlay, checking } from "herdr";

const ALL = `find . -name '*.md' -not -path '*/.*' -not -path './+Templates/*' | sed 's|^\\./||'`;
const RECENT = `git log -n 200 --name-only --format= -- '*.md' ':(exclude).*' | awk '!seen[$0]++' | while IFS= read -r f; do [ -f "$f" ] && printf '%s\\n' "$f"; done | head -12`;
const SHOWN = 12;

// One query token against one path: a subsequence match, scored so that runs of
// consecutive letters, word starts and hits in the file name rank first. null = no match.
function tokenScore(token, path, nameStart) {
  // A literal substring beats scattered letters; at a word start, and in the file name, more so.
  const boundary = (i) => i === 0 || " /-_.(".includes(path[i - 1]);
  let best = -1;
  for (let i = path.indexOf(token); i >= 0; i = path.indexOf(token, i + 1)) {
    const s = 6 * token.length + (boundary(i) ? 8 : 0) + (i >= nameStart ? 10 : 0);
    if (s > best) best = s;
  }
  if (best >= 0) return best;
  // Initials of the file name's words: "fd" -> Figure Drawing.
  const initials = path.slice(nameStart).split(/[\s\-_.()]+/).filter(Boolean).map((w) => w[0]).join("");
  if (token.length >= 2 && initials.startsWith(token)) return 6 * token.length + 12;
  if (token.length >= 2 && initials.includes(token)) return 5 * token.length + 6;
  let score = 0, from = 0, prev = -2;
  for (const ch of token) {
    const i = path.indexOf(ch, from);
    if (i < 0) return null;
    const start = i === 0 || " /-_.(".includes(path[i - 1]);
    score += 1 + (i === prev + 1 ? 5 : 0) + (start ? 4 : 0) + (i >= nameStart ? 2 : 0);
    prev = i;
    from = i + 1;
  }
  return score;
}

export function rank(query, paths) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  for (const p of paths) {
    const lower = p.toLowerCase().replace(/['’]/g, ""); // Wallack's == wallacks
    const nameStart = lower.lastIndexOf("/") + 1;
    let total = 0;
    for (const tk of tokens) {
      const s = tokenScore(tk, lower, nameStart);
      if (s === null) { total = null; break; }
      total += s;
    }
    if (total === null) continue;
    // A token that is a prefix of the file name is what people usually mean.
    if (lower.slice(nameStart).startsWith(tokens[0] ?? "")) total += 10;
    out.push({ path: p, score: total - p.length * 0.05 });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 50).map((r) => r.path);
}

function openNote(path, inObsidian) {
  if (inObsidian) { exec("open", [`obsidian://open?path=${encodeURIComponent(path)}`]); return; }
  setShared("nb.md.file", path);
  const tab = focused()?.tab;
  if (!panes().some((p) => p.mod === "nb-md" && p.tab === tab)) run("pane.split", { direction: "right", mod: "nb-md", props: { file: path } });
}

export default class NbFind extends View {
  init(_props, cx) {
    this.root = `${home()}/Notebook`;
    this.paths = [];
    this.recent = [];
    this.results = [];
    this.at = 0;
    this.input = InputState.new({ placeholder: "Find a note…" });
    this.input.on("change", (_e, cx) => { this.update(); cx.notify(); });
    this.input.on("submit", (e) => this.go(this.results[this.at], Boolean(e?.secondary)));
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    cx.spawn(async (cx) => {
      const [a, r] = await Promise.all([
        exec("sh", ["-c", ALL], { cwd: this.root }).catch(() => null),
        exec("sh", ["-c", RECENT], { cwd: this.root }).catch(() => null),
      ]);
      this.paths = a?.stdout.split("\n").filter(Boolean) ?? [];
      this.recent = r?.stdout.split("\n").filter(Boolean) ?? [];
      this.update();
      cx.notify();
    });
  }

  update() {
    const q = this.input.value().trim();
    this.results = q ? rank(q, this.paths) : this.recent;
    this.at = 0;
  }

  close() {
    if (!checking()) closeOverlay(props().overlay);
  }

  go(rel, inObsidian) {
    if (!rel) return;
    this.close();
    openNote(`${this.root}/${rel}`, inObsidian);
  }

  render() {
    const t = theme();
    const q = this.input.value().trim();
    const n = this.results.length;
    // Keep the selection in view: a window of SHOWN rows that follows it.
    const first = Math.max(0, Math.min(this.at - SHOWN + 3, n - SHOWN));
    const visible = this.results.slice(first, first + SHOWN);

    const row = (rel, i) => {
      const sel = i === this.at;
      const name = rel.split("/").pop().replace(/\.md$/, "");
      const where = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")).split("/").join(" / ") : "Notebook";
      return h_flex().id(`r-${rel}`).h(34).flex_none().px(10).gap(10).items_center().rounded(7)
        .bg(sel ? t.selected : t.popover).cursor_pointer().hover((s) => s.bg(sel ? t.selected : t.hover))
        .on_click((e) => this.go(rel, Boolean(e?.modifiers?.platform)))
        .child(div().flex_1().min_w(0).truncate().text_color(sel ? t.foreground : t.muted).child(name))
        .child(div().flex_none().max_w(260).truncate().text_size(11.5).text_color(t.dim).child(where));
    };

    return v_flex().id("nb-find").w_full().min_h(0).p(14).gap(10).bg(t.popover).text_size(13.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.close(); return; }
        if (e.key === "down") this.at = Math.min(n - 1, this.at + 1);
        else if (e.key === "up") this.at = Math.max(0, this.at - 1);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().h(38).flex_none().px(12).gap(8).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
        .child(Input.new(this.input).flex_1().h_full().text_size(14).text_color(t.foreground)))
      .child(div().px(4).text_size(11).text_color(t.dim)
        .child(q ? `${n === 50 ? "50+" : n} matches in ${this.paths.length} notes` : "Recently modified"))
      .child(v_flex().gap(2).children(visible.map((rel, i) => row(rel, first + i))))
      .when(q && n === 0, (el) => el.child(div().px(10).py(8).text_color(t.dim).child("No notes match")))
      .child(h_flex().px(4).gap(14).text_size(11).text_color(t.dim)
        .child("↑↓ move").child("↵ open").child("⌘↵ Obsidian").child("esc close"));
  }
}
