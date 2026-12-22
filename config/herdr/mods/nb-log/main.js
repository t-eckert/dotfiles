// Today's daily log, rendered live. Clicking a task's box cycles its status
// and writes the change straight back to the file (syncshot commits it).
import { View, div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { STATUS, taskIcon, textColor } from "./tasks.js";
import { theme, home, exec, run, panes, focused, readTextFile, writeTextFile, watchFolder, shared, setShared, checking } from "herdr";

const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MO = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// Herdr's runtime ignores toLocaleDateString options, so format by hand.
const longDate = (d) => `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}`;
const shortDate = (d) => `${WD[d.getDay()].slice(0, 3)} ${d.getDate()} ${MO[d.getMonth()].slice(0, 3)}`;
const CYCLE = [" ", "x", ">", "~", "!"];
const TASK = /^(\s*)- \[(.)\] (.*)$/;

// The |---|---| row under a table's header.
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

// Index just past the table starting at line i, or i when none starts there.
export function tableEnd(lines, i) {
  const rule = lines[i + 1] ?? "";
  if (!lines[i].includes("|") || !rule.includes("|") || !TABLE_RULE.test(rule) || TASK.test(lines[i])) return i;
  let end = i + 2;
  while (end < lines.length && lines[end].includes("|") && !TASK.test(lines[end]) && !/^#{1,6} /.test(lines[end])) end++;
  return end;
}

// A table's lines as one Markdown block. Wikilinks in cells escape their pipe ([[Note\|Alias]]).
export const tableMarkdown = (lines) => lines.map((l) => l.trim().replace(/\[\[[^\]]+\]\]/g, (w) => w.replace("\\|", "|"))).join("\n");

const pad = (n) => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// [[Note|Alias]] reads as Alias, [[Note]] as Note.
const plain = (s) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

// A log line's text as Markdown for TextView: wikilinks become nb: links, embeds drop.
const inline = (s) => s
  .replace(/!\[\[[^\]]+\]\]/g, "")
  .replace(/\[\[([^\]|#]+)(#[^\]|]*)?\|([^\]]+)\]\]/g, (_m, n, _h, a) => `[${a}](nb:${encodeURIComponent(n)})`)
  .replace(/\[\[([^\]|#]+)(#[^\]|]*)?\]\]/g, (_m, n) => `[${n}](nb:${encodeURIComponent(n)})`);

// The log's facts other mods want (the status bar), from the file's text.
export function summarize(text) {
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  const weather = fm?.[1].match(/^weather:\s*"?(.*?)"?\s*$/m)?.[1] ?? null;
  const lines = text.split("\n");
  const open = lines.filter((l) => /^\s*- \[ \] /.test(l)).length;
  const events = lines.map((l) => l.match(/^\s*- \[@\] (.*)$/)?.[1]).filter(Boolean).map(plain);
  return { weather, open, events };
}

export default class NbLog extends View {
  init(_props, cx) {
    this.root = `${home()}/Notebook`;
    this.date = this.wanted();
    this.text = null;
    this.load(cx);
    if (checking()) return;
    // Date rollover and a fallback for missed watch events.
    cx.timer.every(30000, (cx) => {
      if (this.wanted() !== this.date) { this.date = this.wanted(); this.text = null; }
      this.load(cx);
    });
    cx.spawn(async (cx) => {
      for (;;) {
        try { await watchFolder(`${this.root}/Log`); } catch { return; }
        this.load(cx);
      }
    });
  }

  // The calendar (nb-cal) picks a day with shared "nb.log.date"; none means today.
  wanted() { return shared("nb.log.date") ?? today(); }

  path(date = this.date) { return `${this.root}/Log/${date}.md`; }

  load(cx) {
    const date = this.date;
    cx.spawn(async (cx) => {
      const text = await readTextFile(this.path(date)).catch(() => null);
      if (date !== this.date) return;
      // The status bar is about today, whichever day this panel shows.
      const now = today();
      const todays = date === now ? text : await readTextFile(this.path(now)).catch(() => null);
      const summary = todays === null ? null : { date: now, ...summarize(todays) };
      if (JSON.stringify(summary) !== JSON.stringify(shared("nb.log"))) setShared("nb.log", summary);
      if (text === this.text) return;
      this.text = text;
      cx.notify();
    });
  }

  cycle(index, cx) {
    const before = this.text;
    const lines = before.split("\n");
    const m = lines[index].match(TASK);
    if (!m || m[2] === "@") return;
    const next = CYCLE[(CYCLE.indexOf(m[2]) + 1) % CYCLE.length];
    lines[index] = `${m[1]}- [${next}] ${m[3]}`;
    const after = lines.join("\n");
    this.text = after;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(this.path(), after, before);
        if (this.date === today()) setShared("nb.log", { date: this.date, ...summarize(after) });
      } catch {
        // The file changed underneath (Obsidian, an agent): reread, don't clobber.
        this.text = null;
        this.load(cx);
      }
    });
  }

  // Web links open in the browser; wikilinks open in the Notebook viewer pane (nb-md).
  follow(url, cx) {
    if (!url.startsWith("nb:")) { exec("open", [url]); return; }
    const name = decodeURIComponent(url.slice(3)).split("/").pop();
    cx.spawn(async () => {
      const r = await exec("find", [this.root, "-name", `${name}.md`, "-not", "-path", "*/.*", "-print", "-quit"]).catch(() => null);
      const path = r?.stdout.trim();
      if (!path) return;
      setShared("nb.md.file", path);
      const tab = focused()?.tab;
      if (!panes().some((p) => p.mod === "nb-md" && p.tab === tab)) run("pane.split", { direction: "right", mod: "nb-md", props: { file: path } });
    });
  }

  line(id, md, color) {
    return div().flex_1().min_w(0).text_color(color)
      .child(TextView.markdown(id, inline(md)).text_color(color).on_link_click((url, cx) => this.follow(url, cx)));
  }

  rows(t) {
    const lines = this.text.replace(/^---\n[\s\S]*?\n---\n?/, "").split("\n");
    const offset = this.text.split("\n").length - lines.length;
    // Drop headings whose section is empty, so the template's blank sections don't clutter.
    const has = new Set();
    let heading = null;
    lines.forEach((l, i) => {
      if (/^#{2,} /.test(l)) heading = i;
      else if (l.trim() && heading !== null) has.add(heading);
    });
    const out = [];
    let past = 0; // lines before this were drawn as part of a table
    lines.forEach((line, i) => {
      if (i < past) return;
      const index = i + offset;
      if (/^# /.test(line)) return; // the title is in the header
      if (/^#{2,} /.test(line)) {
        if (has.has(i)) out.push(div().pt(out.length ? 14 : 2).pb(4).text_size(11).font_semibold().text_color(t.muted).child(line.replace(/^#+ /, "").toUpperCase()));
        return;
      }
      if (!line.trim()) return;
      // A table only parses whole, so its lines share one TextView.
      const end = tableEnd(lines, i);
      if (end > i) {
        past = end;
        out.push(h_flex().py(6).child(this.line(`tb-${this.date}-${index}`, tableMarkdown(lines.slice(i, end)), t.muted)));
        return;
      }
      const m = line.match(TASK);
      if (m) {
        const status = m[2], depth = Math.floor(m[1].replace(/\t/g, "  ").length / 2);
        const color = textColor(status, t);
        // Only the icon cycles the status, so a click on a link in the text just follows it.
        out.push(h_flex().id(`task-${index}`).pl(depth * 16).py(3).gap(8).items_start()
          .child(div().id(`box-${index}`).flex_none().mt(2).p(1).rounded(4).tooltip(STATUS[status]?.label ?? `[${status}]`)
            .when(status !== "@", (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.cycle(index, cx)))
            .child(taskIcon(status, t)))
          .child(this.line(`t-${this.date}-${index}`, m[3], color)));
        return;
      }
      out.push(h_flex().py(2).child(this.line(`l-${this.date}-${index}`, line.replace(/^\s*- /, "· "), t.muted)));
    });
    return out;
  }

  render(cx) {
    const want = this.wanted();
    if (want !== this.date) { this.date = want; this.text = null; this.load(cx); }
    const t = theme();
    const title = (() => {
      const [y, mo, d] = this.date.split("-").map(Number);
      return longDate(new Date(y, mo - 1, d));
    })();
    return v_flex().id("nb-log").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(14.5)
      .child(h_flex().h(42).flex_none().px(14).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().font_semibold().child(title))
        .when(this.date !== today(), (el) => el.child(div().id("to-today").px(8).h(24).flex().items_center().rounded(6).text_size(12)
          .text_color(t.accent).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => setShared("nb.log.date", null)).child("Back to today"))))
      .child(v_flex().id("nb-log-body").flex_1().min_h(0).overflow_y_scrollbar().px(12).py(10)
        .when(this.text === null, (el) => el.child(div().text_color(t.dim).child(`No log for ${this.date} yet`)))
        .when(this.text !== null, (el) => el.children(this.rows(t))));
  }
}
