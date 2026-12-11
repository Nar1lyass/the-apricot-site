// Static demo only: the sample business-lunch week is re-dated to the current week, so it never looks stale.
export async function demoLunch() {
  const r = await (await fetch('data/lunch.json')).json();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(new Date());
  const d = new Date(today + 'T12:00:00Z');
  const wd = (d.getUTCDay() + 6) % 7; // 0 = Monday
  d.setUTCDate(d.getUTCDate() - wd + (wd >= 5 ? 7 : 0)); // weekend shows next week
  const iso = (x) => x.toISOString().slice(0, 10);
  const monday = iso(d);
  const days = r.days.map((day, i) => { const x = new Date(d); x.setUTCDate(d.getUTCDate() + i); return { ...day, date: iso(x) }; });
  return { today, monday, days };
}
