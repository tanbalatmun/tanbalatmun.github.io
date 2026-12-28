/* Organizer panel: review The Corridor. */
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const LABEL = { reported: "Reported", pending: "Waiting for approval", live: "Live", hidden: "Hidden" };
  let posts = [], show = "todo", q = "";

  async function load() {
    try {
      posts = await TM.data.corridor.all();
      if (document.activeElement !== $("#adminId")) $("#adminId").value = await TM.data.corridor.adminId();
    } catch (e) {
      console.error(e);
      $("#corridorPosts").innerHTML = `<div class="empty">The posts couldn't be loaded: ${esc(e.message || e)}</div>`;
      return;
    }
    draw();
  }

  function draw() {
    const n = (s) => posts.filter((p) => p.status === s).length;
    const todo = n("reported") + n("pending");
    $("#corridorCount").textContent = todo;
    const word = q.toLocaleLowerCase("tr-TR");
    const list = posts
      .filter((p) => (show === "todo" ? p.status === "reported" || p.status === "pending" : show === "all" || p.status === show))
      .filter((p) => !word || [p.name, p.cls, p.text, p.to].join(" ").toLocaleLowerCase("tr-TR").includes(word));
    $("#corridorTabs").innerHTML = [["todo", `Needs review (${todo})`], ["live", `Live (${n("live")})`], ["hidden", `Hidden (${n("hidden")})`], ["all", `All (${posts.length})`]]
      .map(([k, l]) => `<button type="button" data-show="${k}" class="${k === show ? "is-active" : ""}">${l}</button>`).join("");
    $("#corridorPosts").innerHTML = list.length
      ? list.map((p) => `
        <article class="cmod cmod--${p.status}" data-id="${esc(p.id)}">
          <div class="cmod__top"><span class="cmod__status">${LABEL[p.status]}</span><span class="muted">To ${esc(p.to)} · ${esc(new Date(p.created_at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }))}</span></div>
          <p class="cmod__text">${esc(p.text)}</p>
          <div class="cmod__who">Written with the ID of <b>${esc(p.name)}</b>, ${esc(p.cls)}</div>
          ${p.reports.length ? `<div class="cmod__reports">⚑ ${p.reports.map((r) => esc(r.reason)).join(" · ")}</div>` : ""}
          <div class="cmod__btns">
            ${p.status !== "live" ? `<button class="btn btn--primary btn--sm" data-set="live">${p.status === "pending" ? "Approve" : "Put back"}</button>` : ""}
            ${p.status !== "hidden" ? `<button class="btn btn--ghost btn--sm" data-set="hidden">Hide</button>` : ""}
            <button class="btn btn--ghost btn--sm iconbtn--danger" data-del>Delete forever</button>
          </div>
        </article>`).join("")
      : `<div class="empty">${show === "todo" ? "Nothing to review. All quiet in the corridor." : "No posts here."}</div>`;
  }

  $("#corridorTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-show]"); if (b) { show = b.dataset.show; draw(); } });
  $("#corridorSearch").addEventListener("input", (e) => { q = e.target.value.trim(); draw(); });
  $("#adminIdForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = $("#adminId").value.trim();
    try { await TM.data.corridor.setAdminId(code); $("#adminIdMsg").textContent = code ? "Saved. It works now." : "The Admin ID is off."; }
    catch (err) { $("#adminIdMsg").textContent = err.message; }
  });
  $("#corridorRefresh").addEventListener("click", load);
  $("#corridorPosts").addEventListener("click", async (e) => {
    const card = e.target.closest("[data-id]"), b = e.target.closest("button");
    if (!card || !b) return;
    if (b.dataset.set) await TM.data.corridor.setStatus(card.dataset.id, b.dataset.set);
    else if (b.dataset.del !== undefined) {
      if (!confirm("Delete this post forever? The writer's name is deleted too. If a teacher may need it, choose Hide instead.")) return;
      await TM.data.corridor.remove(card.dataset.id);
    }
    load();
  });
  document.querySelector('[data-tab="corridor"]').addEventListener("click", load);
  // badge as soon as the panel opens
  const t = setInterval(() => { if (!$("#dashView").hidden) { clearInterval(t); load(); } }, 500);
})();
