// Kept identical in nb-log/tasks.js and nb-md/tasks.js: Herdr won't let a mod import from another mod's folder.
// Task markers in the Notebook and how they draw. Meanings from the Notebook's AGENTS.md;
// [-] and [/] from how the logs use them (cancelled in early 2026, in progress since Oct 2026).
// Icons live beside this file and are tinted with the color given here.
import { svg, div } from "gpui-kit";

export const STATUS = {
  " ": { icon: "open", label: "open", color: (t) => t.muted },
  x: { icon: "done", label: "done", color: (t) => t.ansi2, faded: true },
  ">": { icon: "deferred", label: "deferred", color: (t) => t.ansi4 },
  "<": { icon: "paused", label: "paused until a date", color: (t) => t.ansi6 },
  "~": { icon: "partial", label: "partly done", color: (t) => t.ansi5 },
  "/": { icon: "progress", label: "in progress", color: (t) => t.ansi5 },
  "!": { icon: "dropped", label: "dropped", color: (t) => t.ansi1, faded: true },
  "-": { icon: "cancelled", label: "cancelled", color: (t) => t.dim, faded: true },
  "@": { icon: "event", label: "event", color: (t) => t.ansi3 },
};

// "- [x] text" (any indent, - or *) -> { indent, status, text }
export const TASK_LINE = /^(\s*)[-*] \[(.)\] (.*)$/;

// The marker as an icon; an unknown marker keeps its [c] text.
export function taskIcon(status, t, size = 15) {
  const s = STATUS[status];
  if (!s) return div().text_size(12).font_family("JetBrains Mono").text_color(t.muted).child(`[${status}]`);
  return svg(`mods/nb-log/icons/${s.icon}.svg`).size(size).flex_none().text_color(s.color(t));
}

export const textColor = (status, t) => STATUS[status]?.faded ? t.dim : t.foreground;
