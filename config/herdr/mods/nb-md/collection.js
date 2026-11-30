// Collections: folders under Collections/ whose items share a template in +Templates.
// The template is the schema. Each frontmatter line's default and trailing comment
// set the field's type:
//   status: # tbr / reading / completed   -> choice
//   rating: # 1-5                         -> stars (max <= 5) or number pills
//   completed: # YYYY-MM-DD               -> date
//   owned: false                          -> toggle (default true/false)
//   aliases: [] / tags: (list below)      -> list (read-only)
//   anything else                         -> text (read-only)
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { readTextFile, exec } from "herdr";

const HIDDEN = new Set(["id", "title", "aliases"]); // the title is in the header

// "…/Notebook/Collections/Books/Babel.md" -> { name: "Books", folder: "…/Collections/Books" }
export function collectionOf(path, root) {
  const rel = path.startsWith(`${root}/Collections/`) ? path.slice(root.length + 13) : null;
  if (!rel) return null;
  const name = rel.split("/")[0];
  return name ? { name, folder: `${root}/Collections/${name}` } : null;
}

function hint(def, comment) {
  const c = (comment ?? "").trim();
  if (/^YYYY-MM-DD$/i.test(c)) return { type: "date" };
  const range = c.match(/^(\d+)\s*-\s*(\d+)$/);
  if (range) return { type: Number(range[2]) <= 5 ? "stars" : "scale", min: Number(range[1]), max: Number(range[2]) };
  if (c.includes(" / ") && !/\betc\b/i.test(c)) return { type: "choice", values: c.split("/").map((v) => v.trim()).filter(Boolean) };
  if (def === "true" || def === "false") return { type: "toggle" };
  if (def === "[]") return { type: "list" };
  return { type: "text" };
}

// The template's frontmatter, in order: [{ key, type, ... }]
export async function loadSchema(root, name) {
  const candidates = [name, name.replace(/s$/, "")];
  for (const c of candidates) {
    const text = await readTextFile(`${root}/+Templates/${c}.md`).catch(() => null);
    if (!text) continue;
    const fm = text.match(/^---\n([\s\S]*?)\n---/);
    if (!fm) continue;
    const fields = [];
    const lines = fm[1].split("\n");
    lines.forEach((line, i) => {
      const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
      if (!m) return;
      const [, key, rest] = m;
      const hash = rest.search(/(^|\s)#/);
      const def = (hash < 0 ? rest : rest.slice(0, hash)).trim();
      const comment = hash < 0 ? null : rest.slice(hash).replace(/^\s*#/, "");
      const isList = def === "" && /^\s+- /.test(lines[i + 1] ?? "");
      fields.push({ key, ...(isList ? { type: "list" } : hint(def, comment)) });
    });
    return { template: c, fields };
  }
  return null;
}

const unquote = (v) => {
  const s = v.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  return s;
};

// Scalars as strings, lists as arrays. Only the subset the Notebook uses.
export function parseFrontmatter(text) {
  const fm = text?.match(/^---\n([\s\S]*?)\n---/);
  const values = {};
  if (!fm) return values;
  let last = null;
  for (const line of fm[1].split("\n")) {
    const item = line.match(/^\s+- (.*)$/);
    if (item && last) { if (!Array.isArray(values[last])) values[last] = []; values[last].push(unquote(item[1])); continue; }
    const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!m) continue;
    last = m[1];
    const v = m[2].trim();
    values[last] = v === "[]" ? [] : v.startsWith("[") && v.endsWith("]") ? v.slice(1, -1).split(",").map(unquote).filter(Boolean) : unquote(v);
  }
  return values;
}

const yaml = (v) => {
  if (v === null || v === undefined || v === "") return "";
  const s = String(v);
  // Plain words, numbers, dates and booleans go bare; anything YAML could misread is quoted.
  return /^\w[\w .\/-]*$/.test(s) && !/^(null|yes|no|on|off)$/i.test(s) ? ` ${s}` : ` ${JSON.stringify(s)}`;
};

// Rewrites one key's line in the frontmatter (or adds it before the closing ---).
export function setField(text, key, value) {
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  if (!fm) return `---\n${key}:${yaml(value)}\n---\n${text}`;
  const lines = fm[1].split("\n");
  const at = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (at >= 0) lines[at] = `${key}:${yaml(value)}`;
  else lines.push(`${key}:${yaml(value)}`);
  return `---\n${lines.join("\n")}\n---${text.slice(fm[0].length)}`;
}

const today = () => {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const truthy = (v) => v === "true" || v === true;

// One typed control. `set(value, cx)` writes it; text and lists are read-only.
export function control(f, value, set, t, idp) {
  const pill = (id, label, on, action) => div().id(`${idp}-${id}`).px(8).h(22).flex().items_center().rounded(11).text_size(12)
    .border_1().border_color(on ? t.accent : t.border).bg(on ? t.accent : t.background).text_color(on ? t.accent_foreground : t.muted)
    .cursor_pointer().hover((s) => on ? s : s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => action(cx)).child(label);
  switch (f.type) {
    case "choice":
      return h_flex().flex_wrap().gap(4).children(f.values.map((v) => pill(v, v, value === v, (cx) => set(value === v ? "" : v, cx))))
        .when(Boolean(value) && !f.values.includes(value), (el) => el.child(pill("other", value, true, (cx) => set("", cx))));
    case "stars": {
      const n = Number(value) || 0;
      return h_flex().gap(2).children(Array.from({ length: f.max }, (_, i) => i + 1).map((k) =>
        div().id(`${idp}-s${k}`).text_size(16).cursor_pointer().text_color(k <= n ? t.accent : t.dim).hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => set(n === k ? "" : String(k), cx)).child(k <= n ? "★" : "☆")));
    }
    case "scale":
      return h_flex().flex_wrap().gap(3).children(Array.from({ length: f.max - f.min + 1 }, (_, i) => f.min + i).map((k) =>
        pill(`n${k}`, String(k), String(value) === String(k), (cx) => set(String(value) === String(k) ? "" : String(k), cx))));
    case "toggle": {
      const on = truthy(value);
      return div().id(`${idp}-tg`).w(34).h(18).rounded(9).p(2).flex().cursor_pointer().bg(on ? t.accent : t.hover)
        .when(on, (el) => el.justify_end()).on_click((_e, cx) => set(on ? "false" : "true", cx))
        .child(div().size(14).rounded(7).bg(on ? t.accent_foreground : t.muted));
    }
    case "date":
      return h_flex().gap(6).items_center()
        .child(div().text_color(value ? t.foreground : t.dim).child(value || "—"))
        .child(pill("today", "Today", false, (cx) => set(today(), cx)))
        .when(Boolean(value), (el) => el.child(pill("clear", "Clear", false, (cx) => set("", cx))));
    case "list":
      return h_flex().flex_wrap().gap(4).children((Array.isArray(value) ? value : []).map((v, i) =>
        div().id(`${idp}-l${i}`).px(6).h(20).flex().items_center().rounded(4).bg(t.hover).text_size(11.5).text_color(t.muted).child(v)));
    default:
      if (/^https?:\/\//.test(value ?? "")) return div().id(`${idp}-url`).truncate().text_color(t.accent).cursor_pointer()
        .on_click(() => exec("open", [value])).child(value);
      return div().text_color(value ? t.foreground : t.dim).child(value || "—");
  }
}

// The metadata card above an item's body.
export function card(schema, values, set, t) {
  const rows = schema.fields.filter((f) => !HIDDEN.has(f.key));
  return v_flex().id("nb-card").mb(14).p(12).gap(7).rounded(8).bg(t.surface ?? t.chrome).border_1().border_color(t.border).text_size(13)
    .children(rows.map((f) => h_flex().id(`row-${f.key}`).gap(10).items_start()
      .child(div().w(110).flex_none().pt(2).text_size(12).text_color(t.dim).child(f.key.replace(/_/g, " ")))
      .child(div().flex_1().min_w(0).child(control(f, values[f.key], (v, cx) => set(f.key, v, cx), t, `c-${f.key}`)))));
}

// Every item's frontmatter scalars in one pass: [{ path, values }]
export async function loadItems(folder) {
  const script = `for f in *.md; do awk 'FNR==1 && !/^---/ { exit } /^---/ { n++; if (n == 2) exit; next } n == 1 && /^[A-Za-z_][A-Za-z0-9_-]*:/ { k = $0; sub(/:.*/, "", k); v = $0; sub(/^[^:]*:[ ]*/, "", v); printf "%s\\t%s\\t%s\\n", FILENAME, k, v }' "$f"; done`;
  const r = await exec("sh", ["-c", script], { cwd: folder });
  const items = new Map();
  for (const line of r.stdout.split("\n")) {
    if (!line) continue;
    const [file, key, ...rest] = line.split("\t");
    if (!items.has(file)) items.set(file, { path: `${folder}/${file}`, values: {} });
    items.get(file).values[key] = unquote(rest.join("\t"));
  }
  // Files without frontmatter still belong to the collection.
  const all = await exec("sh", ["-c", "ls *.md"], { cwd: folder });
  for (const f of all.stdout.split("\n").filter(Boolean)) if (!items.has(f)) items.set(f, { path: `${folder}/${f}`, values: {} });
  return [...items.values()];
}

// Columns: title, the first descriptive text field (author), then every typed field.
export function columns(schema) {
  const text = schema.fields.find((f) => f.type === "text" && !HIDDEN.has(f.key) && !["url", "recommended_by", "description", "maps_url", "address", "phone"].includes(f.key));
  const typed = schema.fields.filter((f) => ["choice", "stars", "scale", "toggle", "date"].includes(f.type));
  return [{ key: "title", type: "title" }, ...(text ? [text] : []), ...typed];
}

export const itemTitle = (item) => item.values.title || item.path.split("/").pop().replace(/\.md$/, "");
