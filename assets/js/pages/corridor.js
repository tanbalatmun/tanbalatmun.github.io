/* The Corridor: posts between delegates. Names are only ever shown to organizers. */
(function () {
  const { esc } = TM;
  const MAX = 280;
  const REASONS = ["Bullying or insult", "About someone's private life or looks", "Names or contact details", "Something else"];

  const ago = (iso) => {
    const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
    if (m < 1) return "just now";
    if (m < 60) return `${m} min ago`;
    if (m < 1440) return `${Math.round(m / 60)} h ago`;
    return `${Math.round(m / 1440)} d ago`;
  };

  // "17:00"–"23:00"; also works across midnight. Empty = always open.
  function isOpenNow(c) {
    if (!c.openFrom || !c.openTo) return true;
    const now = new Date(), n = now.getHours() * 60 + now.getMinutes();
    const min = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
    const a = min(c.openFrom), b = min(c.openTo);
    return a <= b ? n >= a && n < b : n >= a || n < b;
  }

  // the test page works while The Corridor is still closed
  const TEST = document.body.dataset.test !== undefined;
  let filter = "";

  async function drawList(content) {
    const el = document.getElementById("corridorList");
    let all;
    try { all = await TM.data.corridor.list(); }
    catch (e) { console.error(e); el.innerHTML = `<p class="sponsors-empty">The posts couldn't be loaded. Check your connection and refresh the page.</p>`; return; }
    const posts = all.filter((p) => !filter || p.to === filter);
    el.innerHTML = posts.length
      ? posts
          .map(
            (p) => `
        <article class="cpost" data-id="${esc(p.id)}">
          <header><span class="cpost__to">To ${esc(p.to)}</span><time datetime="${esc(p.created_at)}">${esc(ago(p.created_at))}</time></header>
          <p>${esc(p.text)}</p>
          <footer><button type="button" class="cpost__report" data-report>⚑ Report</button></footer>
        </article>`
          )
          .join("")
      : `<p class="sponsors-empty">Nothing here yet. Be the first to break the silence.</p>`;
  }

  function render(content) {
    const root = document.getElementById("corridorRoot");
    const c = content.corridor || {};
    if (!c.enabled && !TEST) {
      root.innerHTML = ""; // corridor.html only says "Something is coming" until an organizer opens it
      return;
    }
    if (!TEST) {
      document.title = "The Corridor — TanMUN'27";
      document.querySelector(".page-head .eyebrow").textContent = "Off the record";
      document.querySelector(".page-head h1").textContent = "The Corridor";
      document.querySelector(".page-head .lead").textContent = "What happens between sessions: rumours, shout-outs and inside jokes from the delegates of TanMUN.";
    }
    const targets = ["Everyone", ...content.committees.map((x) => x.code), "Press", "Organizers"];
    const open = TEST || isOpenNow(c);
    root.innerHTML = `
      <div class="corridor">
        <form class="form-card" id="corridorForm" novalidate ${open ? "" : "hidden"}>
          <h2>Say something</h2>
          <div class="field"><label for="cTo">To</label>
            <select id="cTo">${targets.map((x) => `<option>${esc(x)}</option>`).join("")}</select></div>
          <div class="field" data-f="text"><label for="cText">Your message</label>
            <textarea id="cText" maxlength="${MAX}" placeholder="What's the word in the corridor?"></textarea>
            <div class="ccount"><span id="cCount">0</span> / ${MAX}</div><span class="field__error"></span></div>
          <div class="field" data-f="code"><label for="cCode">Your 4-digit delegate ID</label>
            <input id="cCode" class="ccode" type="text" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="••••" aria-describedby="cCodeNote cPrivacy"><span class="field__error"></span><p class="ccode-note" id="cCodeNote">Your personal 4-digit ID was sent to you by email. Can't find it? Check your spam folder.</p></div>
          <p class="cprivacy" id="cPrivacy"><b>Other students won't see who you are. Teachers and organizers will.</b> Your ID is linked to your name and committee.</p>
          <details class="crules"><summary>The rules</summary>
            <ul><li>Keep it fun. No insults, threats or bullying.</li><li>Nothing about anyone's looks, family, health or private life.</li>
            <li>No phone numbers, links or social media accounts.</li><li>Keep your ID secret. Posts written with it count as yours.</li><li>Never use someone else's ID.</li></ul></details>
          <div class="field" data-f="ok"><label class="school__check"><input type="checkbox" id="cOk"><span>I'll follow the rules, and I know organizers can see who I am.</span></label><span class="field__error"></span></div>
          <div class="form-actions"><button class="btn btn--primary" id="cSend">Post it</button><span class="form-error" id="cErr" hidden></span></div>
        </form>
        ${open ? "" : `<div class="form-card success"><h2>Writing opens at ${esc(c.openFrom)}</h2><p>You can still read what's going around.</p></div>`}
        <section>
          <div class="cfilter">${["", ...targets].map((x) => `<button type="button" data-filter="${esc(x)}" class="${x === filter ? "is-active" : ""}">${x ? esc(x) : "All"}</button>`).join("")}</div>
          <div id="corridorList"></div>
        </section>
      </div>
      <dialog class="creport" id="reportBox"><form method="dialog"><h3>Report this post</h3>
        <p class="muted">It disappears straight away and an organizer reviews it.</p>
        ${REASONS.map((r, i) => `<label><input type="radio" name="reason" value="${esc(r)}" ${i ? "" : "checked"}> ${esc(r)}</label>`).join("")}
        <div class="form-actions"><button class="btn btn--primary btn--sm" value="yes">Report</button><button class="btn btn--ghost btn--sm" value="no">Cancel</button></div></form></dialog>`;

    const $ = (id) => document.getElementById(id);
    const err = (f, msg) => { const el = root.querySelector(`[data-f="${f}"]`); el.classList.toggle("has-error", !!msg); el.querySelector(".field__error").textContent = msg || ""; };
    $("cCode").addEventListener("input", () => { $("cCode").value = $("cCode").value.replace(/\D/g, ""); });
    $("cText").addEventListener("input", () => { $("cCount").textContent = $("cText").value.length; });
    root.querySelector(".cfilter").addEventListener("click", (e) => {
      const b = e.target.closest("[data-filter]");
      if (!b) return;
      filter = b.dataset.filter;
      root.querySelectorAll("[data-filter]").forEach((x) => x.classList.toggle("is-active", x === b));
      drawList(content);
    });

    $("corridorForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = $("cText").value.trim(), code = $("cCode").value;
      const bad = {
        text: text.length < 3 ? "Write something first." : TM.data.corridor.check(text),
        code: /^\d{4}$/.test(code) ? "" : "Enter your 4-digit ID.",
        ok: $("cOk").checked ? "" : "Please accept the rules.",
      };
      Object.entries(bad).forEach(([f, m]) => err(f, m));
      if (Object.values(bad).some(Boolean)) return;
      $("cSend").disabled = true;
      $("cErr").hidden = true;
      try {
        const status = await TM.data.corridor.post({ to: $("cTo").value, text, code, approveFirst: !!c.approveFirst, closed: !c.enabled });
        $("cText").value = ""; $("cCount").textContent = "0"; $("cOk").checked = false; $("cCode").value = "";
        $("cErr").hidden = false; $("cErr").className = "form-error cdone";
        $("cErr").textContent = status === "pending" ? "Sent! It appears after an organizer approves it." : "Posted!";
        drawList(content);
      } catch (x) {
        $("cCode").value = x.keepCode ? code : "";
        $("cErr").hidden = false; $("cErr").className = "form-error"; $("cErr").textContent = x.message;
      }
      $("cSend").disabled = false;
    });

    let reporting = null;
    $("corridorList").addEventListener("click", (e) => {
      if (!e.target.closest("[data-report]")) return;
      reporting = e.target.closest("[data-id]").dataset.id;
      $("reportBox").returnValue = "no";
      $("reportBox").showModal();
    });
    $("reportBox").addEventListener("close", async () => {
      if ($("reportBox").returnValue !== "yes" || !reporting) return;
      try { await TM.data.corridor.report(reporting, root.querySelector('[name="reason"]:checked').value); }
      catch (e) { console.error(e); alert("The report wasn't sent. Check your connection and try again."); return; }
      reporting = null;
      drawList(content);
    });
    drawList(content);
  }
  TM.boot(render);
})();
