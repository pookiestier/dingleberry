/* What's New: entries in data/changelog.json, newest first, grouped by date. */
boot(async () => {
  const data = await local("data/changelog.json");
  const entries = data.entries || [];
  const root = $("#changelog");
  if (!entries.length) {
    root.innerHTML = `<p class="muted">No updates yet.</p>`;
    return;
  }
  const fmt = (iso) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  };
  const days = [];
  for (const e of entries) {
    if (!days.length || days[days.length - 1].date !== e.date) days.push({ date: e.date, items: [] });
    days[days.length - 1].items.push(e);
  }
  root.innerHTML = days.map((day) => `
    <section class="wn-day">
      <h2 class="wn-date">${esc(fmt(day.date))}</h2>
      ${day.items.map((e) => `
        <article class="card wn-entry">
          <h3>${esc(e.title)}</h3>
          <p>${esc(e.summary)}</p>
          ${e.link ? `<p class="wn-more"><a href="${esc(e.link)}">Read more</a></p>` : ""}
        </article>`).join("")}
    </section>`).join("");
});
