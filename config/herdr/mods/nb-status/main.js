// The Notebook status bar: date and weather, today's open tasks and next event
// (both from nb-log's shared summary), syncshot's state with a pause toggle,
// a warning (toast, Dock badge) when syncshot's log shows it failing,
// and quick-launch buttons that start Claude on a Notebook command in a new tab.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, home, exec, run, shared, checking, notify, setBadge } from "herdr";
import { syncHealth } from "./health.js";

const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MO = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// Herdr's runtime ignores toLocaleDateString options, so format by hand.
const longDate = (d) => `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}`;
const shortDate = (d) => `${WD[d.getDay()].slice(0, 3)} ${d.getDate()} ${MO[d.getMonth()].slice(0, 3)}`;
const OWNER = "herdr";
const LOG = "Library/Logs/syncshot.log";
const TOAST_EVERY = 3600000; // fetch failures come in bursts; one toast an hour is plenty
const LAUNCH = [
  { label: "Today", task: "/today" },
  { label: "Capture", task: "/quick-capture" },
  { label: "Weekly plan", task: "/weekly-plan" },
];

// An event's start and end in minutes after midnight, read the way log.py's
// event_minutes does: a bare 7-11 is morning, a bare 12-6 afternoon, and a
// trailing AM/PM (`7–8:30 PM`) applies to both ends. Untimed events give null.
const TIME = /^(\d{1,2})(?::(\d{2}))?(?:\s*([AP]M))?(?:\s*[–-]\s*(\d{1,2})(?::(\d{2}))?(?:\s*([AP]M))?)?(?=\s)/;
const toMinutes = (h, m, marker) => {
  if (h > 12 || m > 59) return null;
  if (marker === "AM") h = h === 12 ? 0 : h;
  else if (marker === "PM") h = h === 12 ? 12 : h + 12;
  else if (h >= 1 && h <= 6) h += 12;
  return h * 60 + m;
};
const span = (text) => {
  const m = text.match(TIME);
  if (!m) return null;
  const start = toMinutes(Number(m[1]), Number(m[2] ?? 0), m[3] ?? m[6]);
  if (start === null) return null;
  const end = m[4] ? toMinutes(Number(m[4]), Number(m[5] ?? 0), m[6]) : null;
  return { start, end: end !== null && end > start ? end : start };
};
// The event on now or next up today; null once the last one has ended.
const nextEvent = (events, now) => {
  const mins = now.getHours() * 60 + now.getMinutes();
  return events.find((e) => { const s = span(e); return s && s.end > mins; }) ?? null;
};

const ago = (s) => s < 90 ? "just now" : s < 5400 ? `${Math.round(s / 60)}m ago` : s < 129600 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;

export default class NbStatus extends View {
  init(_props, cx) {
    this.root = `${home()}/Notebook`;
    this.script = `${home()}/Repos/github.com/t-eckert/syncshot/syncshot.py`;
    this.sync = null;
    this.refresh(cx);
    if (checking()) return;
    cx.timer.every(10000, (cx) => this.refresh(cx));
  }

  syncshot(args) {
    return exec("env", [`SYNCSHOT_OWNER=${OWNER}`, "python3", this.script, ...args], { cwd: this.root });
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      const [status, last, agent, log] = await Promise.all([
        this.syncshot(["status"]).catch(() => null),
        exec("git", ["log", "-1", "--format=%ct"], { cwd: this.root }).catch(() => null),
        exec("launchctl", ["list", "org.nix-community.home.syncshot"]).catch(() => null),
        exec("tail", ["-n", "150", `${home()}/${LOG}`]).catch(() => null),
      ]);
      const out = status?.stdout ?? "";
      const owners = [...out.matchAll(/^\s+(\S+)\s+until/gm)].map((m) => m[1]);
      this.sync = {
        ok: status?.code === 0,
        running: agent?.code === 0 && /"PID" = \d+/.test(agent.stdout),
        paused: owners.length > 0,
        mine: owners.includes(OWNER),
        owners,
        last: Number(last?.stdout.trim()) || null,
        health: log?.code === 0 ? syncHealth(log.stdout) : { failing: false },
      };
      this.alert(this.sync.health);
      cx.notify();
    });
  }

  // Badge while failing; a toast when a failure starts, at most hourly.
  alert(h) {
    if (checking()) return;
    if (h.failing !== this.failing) setBadge(h.failing ? "!" : null);
    if (h.failing && !this.failing && Date.now() - (this.toasted ?? 0) > TOAST_EVERY) {
      this.toasted = Date.now();
      notify({ title: "syncshot is failing", body: `${h.count} errors in 10 minutes: ${h.why}. Click for the log.`, level: "warning", timeout: 15000,
        action: { name: "tab.new", args: { name: "syncshot log", folder: home(), argv: ["tail", "-n", "60", "-f", `${home()}/${LOG}`] } } });
    }
    this.failing = h.failing;
  }

  toggle(cx) {
    const s = this.sync;
    if (!s || (s.paused && !s.mine)) return; // someone else's lease isn't ours to release
    cx.spawn(async (cx) => {
      await this.syncshot(s.mine ? ["resume"] : ["pause", "30m"]).catch(() => null);
      this.refresh(cx);
    });
  }

  launch(item) {
    run("tab.new", { name: item.label.toLowerCase(), folder: this.root, argv: ["claude"], task: item.task });
  }

  render() {
    const t = theme();
    const log = shared("nb.log");
    const s = this.sync;
    const dot = (c) => div().size(6).rounded(3).bg(c);
    const sep = () => div().text_color(t.dim).child("·");

    const now = new Date();
    const date = shortDate(now);
    const next = log?.events?.length ? nextEvent(log.events, now) : null;

    let syncLabel = "syncshot …", syncColor = t.dim;
    if (s) {
      const age = s.last ? ago(Math.floor(Date.now() / 1000) - s.last) : "never";
      if (!s.ok) { syncLabel = "syncshot: status failed"; syncColor = t.blocked; }
      else if (s.paused) { syncLabel = `syncshot paused by ${s.owners.join(", ")}`; syncColor = t.blocked; }
      else if (s.health.failing) { syncLabel = `syncshot failing · ${s.health.why} · last commit ${age}`; syncColor = t.blocked; }
      else if (!s.running) { syncLabel = `syncshot not running · last commit ${age}`; syncColor = t.blocked; }
      else { syncLabel = `synced · last commit ${age}`; syncColor = t.working ?? t.accent; }
    }
    const canToggle = s && s.ok && (!s.paused || s.mine);

    return h_flex().id("nb-status").size_full().px(14).gap(10).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(div().text_color(t.foreground).child(date))
      .when(Boolean(log?.weather), (el) => el.child(sep()).child(div().truncate().max_w(260).child(log.weather)))
      .child(sep())
      .child(div().child(log ? `${log.open} open` : "no log today"))
      .when(Boolean(next), (el) => el.child(sep()).child(div().text_color(t.accent).truncate().max_w(220).child(`@ ${next}`)))
      .child(sep())
      .child(h_flex().id("sync").gap(6).items_center().px(6).h(20).rounded(5)
        .when(canToggle, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).on_click((_e, cx) => this.toggle(cx))
          .tooltip(s?.mine ? "Resume syncing" : "Pause syncing for 30 minutes"))
        .child(dot(syncColor)).child(syncLabel))
      .child(div().flex_1())
      .children(LAUNCH.map((item) => div().id(`launch-${item.task}`).px(8).h(20).flex().items_center().rounded(5).border_1().border_color(t.border)
        .cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => this.launch(item)).child(item.label)));
  }
}
