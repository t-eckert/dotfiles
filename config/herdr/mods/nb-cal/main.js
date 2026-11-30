// A small Sunday-first month calendar under the log panel. Days with a log are
// bright, others dim; clicking a day shows its log in nb-log (shared "nb.log.date").
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, home, exec, shared, setShared, checking } from "herdr";

const MO = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const today = () => { const d = new Date(); return iso(d.getFullYear(), d.getMonth(), d.getDate()); };

export default class NbCal extends View {
  init(_props, cx) {
    this.root = `${home()}/Notebook`;
    const [y, m] = (shared("nb.log.date") ?? today()).split("-").map(Number);
    this.year = y;
    this.month = m - 1;
    this.logs = new Map(); // "YYYY-MM" -> Set of ISO dates with a log
    this.fetch(cx);
    if (checking()) return;
    cx.timer.every(60000, (cx) => this.fetch(cx));
  }

  key() { return `${this.year}-${pad(this.month + 1)}`; }

  fetch(cx) {
    const key = this.key();
    cx.spawn(async (cx) => {
      const r = await exec("sh", ["-c", `ls Log | grep -E '^${key}-[0-9]{2}\\.md$'`], { cwd: this.root }).catch(() => null);
      if (!r) return;
      this.logs.set(key, new Set(r.stdout.split("\n").filter(Boolean).map((f) => f.replace(/\.md$/, ""))));
      cx.notify();
    });
  }

  move(by, cx) {
    const d = new Date(this.year, this.month + by, 1);
    this.year = d.getFullYear();
    this.month = d.getMonth();
    if (!this.logs.has(this.key())) this.fetch(cx);
    cx.notify();
  }

  goToday(cx) {
    const d = new Date();
    this.year = d.getFullYear();
    this.month = d.getMonth();
    setShared("nb.log.date", null);
    if (!this.logs.has(this.key())) this.fetch(cx);
    cx.notify();
  }

  render() {
    const t = theme();
    const now = today();
    const selected = shared("nb.log.date") ?? now;
    const have = this.logs.get(this.key()) ?? new Set();
    const first = new Date(this.year, this.month, 1).getDay();
    const days = new Date(this.year, this.month + 1, 0).getDate();
    const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
    while (cells.length % 7) cells.push(null);
    const weeks = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

    const arrow = (id, label, by) => div().id(id).size(24).flex().items_center().justify_center().rounded(6).text_color(t.muted)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.move(by, cx)).child(label);

    const cell = (d) => {
      if (d === null) return div().flex_1().h(24);
      const date = iso(this.year, this.month, d);
      const isSel = date === selected, isToday = date === now, has = have.has(date);
      return div().id(`d-${date}`).flex_1().h(24).flex().items_center().justify_center().rounded(6).text_size(12)
        .when(isSel, (el) => el.bg(t.accent).text_color(t.accent_foreground).font_semibold())
        .when(!isSel, (el) => el.text_color(has ? t.foreground : t.dim).hover((s) => s.bg(t.hover)))
        .when(isToday && !isSel, (el) => el.border_1().border_color(t.accent))
        .cursor_pointer()
        .on_click(() => setShared("nb.log.date", date === now ? null : date))
        .child(String(d));
    };

    return v_flex().id("nb-cal").size_full().rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).px(10).py(8).gap(2)
      .child(h_flex().h(28).items_center().gap(4)
        .child(arrow("prev", "‹", -1))
        .child(div().id("month").flex_1().text_center().text_size(13).font_semibold().text_color(t.foreground).cursor_pointer()
          .on_click((_e, cx) => this.goToday(cx)).tooltip("Back to today").child(`${MO[this.month]} ${this.year}`))
        .child(arrow("next", "›", 1)))
      .child(h_flex().h(20).children(["S", "M", "T", "W", "T", "F", "S"].map((l, i) =>
        div().id(`wd-${i}`).flex_1().text_center().text_size(10.5).text_color(t.dim).child(l))))
      .children(weeks.map((w, i) => h_flex().id(`w-${i}`).gap(2).children(w.map(cell))));
  }
}
