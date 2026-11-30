// The agents strip in the Notebook sidebar: every agent Herdr knows about, one row each,
// with its state (working, needs you, finished, idle). Click goes to that agent's tab.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, agents, run } from "herdr";

// Blocked first (it's waiting on you), then working, finished, idle.
const RANK = { blocked: 0, working: 1, done: 2, idle: 3 };
const WORD = { blocked: "needs you", working: "working", done: "finished", idle: "idle" };

// The tab's name, unless it's only Herdr's number; then the terminal's title.
function label(a) {
  const tab = a.tab_name && !/^\d+$/.test(a.tab_name) ? a.tab_name : null;
  return tab ?? (a.title?.trim() || a.program?.name || `Tab ${a.tab_index + 1}`);
}

export default class NbAgents extends View {
  render() {
    const t = theme();
    // A folded sidebar has room for the name only; the mark carries the state.
    const narrow = (this.width ?? 240) < 170;
    const list = [...agents()].sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) || a.tab_index - b.tab_index);
    const color = (s) => ({ blocked: t.blocked, working: t.working, done: t.done, idle: t.dim })[s] ?? t.dim;

    const mark = (a) => a.status === "working"
      ? svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)
      : a.status === "idle"
        ? div().size(7).mx(2).flex_none().rounded(4).border(1.5).border_color(t.dim)
        : div().size(7).mx(2).flex_none().rounded(4).bg(color(a.status));

    const row = (a) => h_flex().id(`ag-${a.address}`).h(24).flex_none().px(8).gap(7).items_center().rounded(6)
      .cursor_pointer().bg(a.focused ? t.selected : t.chrome).hover((s) => s.bg(t.hover))
      .on_click(() => run("agent.focus", { terminal: a.address }))
      .child(mark(a))
      .child(div().flex_1().min_w(0).truncate().text_color(a.focused || a.status === "blocked" ? t.foreground : t.muted).child(label(a)))
      .when(!narrow, (el) => el.child(div().flex_none().text_size(10.5).text_color(a.status === "idle" ? t.dim : color(a.status)).child(WORD[a.status] ?? a.status)));

    const waiting = list.filter((a) => a.status === "blocked").length;
    return v_flex().id("nb-agents").size_full()
      .on_size_change((size, cx) => { const w = size?.width ?? size?.[0]; if (w && Math.abs(w - (this.width ?? 0)) > 1) { this.width = w; cx.notify(); } }).min_h(0).bg(t.chrome).text_size(12.5)
      .child(h_flex().px(10).pt(10).pb(4).gap(6).text_size(11).font_semibold().text_color(t.dim)
        .child("AGENTS")
        .when(waiting > 0, (el) => el.child(div().text_color(t.blocked).child(`${waiting} waiting`))))
      .child(v_flex().id("nb-agents-body").flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(6).gap(1)
        .when(list.length === 0, (el) => el.child(div().px(8).py(4).text_color(t.dim).child("None running")))
        .children(list.map(row)));
  }
}
