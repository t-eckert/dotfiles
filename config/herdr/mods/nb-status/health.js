// Kept in sync with the copy tested in the scratchpad; pure, so it runs under node too.
// Reads the tail of syncshot's log: failing when the newest event is an ERROR
// and at least `need` errors landed within `windowMin` minutes, with no success after.
export function syncHealth(text, now = new Date(), need = 3, windowMin = 10) {
  const lines = text.split("\n");
  const events = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) (\w+)\s+(.*)$/);
    if (!m) continue;
    // The reason sits in git's output just before the ERROR line.
    let why = "";
    if (m[3] === "ERROR") {
      let j = i; while (j > 0 && i - j < 12 && !/^\d{4}-\d{2}-\d{2} /.test(lines[j - 1])) j--;
      const before = lines.slice(j, i).join("\n");
      why = /agent refused operation|Permission denied \(publickey\)/.test(before) ? "ssh key refused"
        : /Connection reset|Could not resolve|timed out|Network is unreachable/.test(before) ? "network"
        : /conflict/i.test(before + m[4]) ? "rebase conflict"
        : m[4].replace(/^An error occurred while syncing: /, "").slice(0, 80);
    }
    events.push({ at: new Date(`${m[1]}T${m[2]}`), level: m[3], why });
  }
  const last = events[events.length - 1];
  if (!last || last.level !== "ERROR") return { failing: false };
  const since = now - windowMin * 60000;
  const recent = [];
  for (let i = events.length - 1; i >= 0 && events[i].level === "ERROR"; i--) if (events[i].at >= since) recent.push(events[i]);
  return { failing: recent.length >= need, count: recent.length, why: last.why, at: last.at };
}
