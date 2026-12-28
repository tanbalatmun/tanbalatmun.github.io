/*
 * Organizer panel: the allocation list (from the placement Excel files),
 * the 4-digit delegate IDs and the allocation email.
 * Loaded before admin.js, which calls TM.allocations.start() after login.
 */
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const low = (s) => String(s || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
  // "Ilgın", "ILGIN" and "ilgin" count as the same name
  const key = (s) => low(s).replace(/ı/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const tidy = (s) => String(s == null ? "" : s).trim().replace(/\s+/g, " ");
  // how many letters differ
  function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  }
  // "tanokulkari.com" is a typo of an address many people use
  const USUAL = ["tanokullari.com", "gmail.com", "hotmail.com", "icloud.com", "outlook.com", "yahoo.com"], REAL = ["mail.com", "ymail.com", "email.com"];
  const typo = (s) => { const d = s.split("@")[1].toLowerCase(); return !USUAL.includes(d) && !REAL.includes(d) && USUAL.some((u) => distance(d, u) <= 2); };
  const okEmail = (s) => /^[a-z0-9._%+'-]+@([a-z0-9-]+\.)+[a-z]{2,}$/i.test(s) && !typo(s);
  const day = (iso) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;

  // The words organizers write in [ ] in the email
  const TAG = { name: "Name and Surname", committee: "Committee", role: "Allocation", code: "ID", date: "Date", place: "Place" };
  const TAG_RE = /\[([^[\]\n]+)\]/g;
  const tagKey = (t) => Object.keys(TAG).find((k) => TAG[k].toLowerCase() === tidy(t).toLowerCase()) || "";
  const tagsIn = (text) => [...text.matchAll(TAG_RE)].map((m) => m[1]);

  let content = null, apps = [], people = [], template = null, mailUrl = "", tplDirty = false;
  let show = "list", q = "", only = "";

  function say(msg, type) {
    const el = $("#toast");
    el.textContent = msg;
    el.className = "toast is-visible" + (type ? " toast--" + type : "");
    clearTimeout(say.t);
    say.t = setTimeout(() => (el.className = "toast"), 4000);
  }
  const attempt = async (fn) => {
    try { await fn(); } catch (err) { console.error(err); say(err.message || String(err), "error"); }
  };
  async function refresh() {
    people = await TM.data.allocations.all();
    if (!tplDirty) template = await TM.data.allocations.template();
    mailUrl = await TM.data.allocations.mailUrl();
    draw();
  }

  // The placement files have no email addresses, so they come from the applications.
  // guess = the name is only similar, somebody has to check it
  function fromApplications(name) {
    const k = key(name), newest = (l) => l.reduce((a, b) => (Number(b.id) > Number(a.id) ? b : a));
    const same = apps.filter((a) => key(a.full_name) === k);
    if (same.length) return { email: tidy(newest(same).email), guess: "" };
    const words = k.split(" "), inside = (a, b) => a.length > 1 && a.every((w) => b.includes(w));
    const close = apps.filter((a) => { const o = key(a.full_name), w = o.split(" "); return inside(words, w) || inside(w, words) || distance(k, o) <= 2; });
    if (!close.length || new Set(close.map((a) => key(a.full_name))).size > 1) return { email: "", guess: "" };
    const a = newest(close);
    return { email: tidy(a.email), guess: tidy(a.full_name) };
  }

  // ---------- email ----------
  const codesOf = () => content.committees.map((c) => c.code);
  const committeeName = (code) => {
    const c = content.committees.find((x) => x.code === code);
    const name = c && c.name && c.name.en;
    return name ? `${name} (${code})` : code;
  };
  const common = () => ({ date: content.conference.dateLabel.en, place: content.conference.venue.en });
  const valuesFor = (p) => ({ name: p.name, committee: committeeName(p.committee), role: p.role, code: p.code, ...common() });
  const sample = () => ({ name: "Sample Delegate", committee: committeeName(codesOf()[0]), role: "France", code: "0000", ...common() });
  // one pass, so a name that happens to contain [ID] is never filled in again
  const fill = (text, v) => text.replace(TAG_RE, (m, t) => v[tagKey(t)] || m);
  const snapshot = (p) => [p.name, p.email, p.committee, p.role, p.code].join("|");
  const state = (p) => (!p.sent ? "new" : p.sent.snapshot === snapshot(p) ? "sent" : "changed");
  function mail(p) {
    const v = valuesFor(p);
    const missing = [...new Set(tagsIn(template.subject + "\n" + template.body).filter((x) => !v[tagKey(x)]))].map((x) => `[${x}] has no value`);
    if (!okEmail(p.email)) missing.unshift(p.email ? "the email address is wrong" : "no email address");
    else if (p.guess) missing.unshift("the email address has to be checked");
    return { id: p.id, to: p.email, subject: fill(template.subject, v), body: fill(template.body, v), missing, snapshot: snapshot(p) };
  }
  const mailTag = (p) => {
    if (!okEmail(p.email)) return `<span class="tag tag--warn">${p.email ? "Wrong address" : "No address"}</span>`;
    if (p.guess) return `<span class="tag tag--warn">Check the address</span>`;
    const s = state(p);
    return s === "new" ? `<span class="tag">Not sent</span>` : s === "sent" ? `<span class="tag tag--advanced">Sent ${esc(day(p.sent.at))}</span>` : `<span class="tag tag--warn">Changed since the email</span>`;
  };

  // ---------- dialogs ----------
  function dialog(html, onOk) {
    const d = $("#mailDialog");
    d.innerHTML = html;
    d.onclick = (e) => { if (e.target.closest("[data-close]")) d.close(); };
    const f = d.querySelector("form");
    if (f) f.onsubmit = (e) => {
      e.preventDefault();
      const b = f.querySelector("[type=submit]");
      b.disabled = true;
      attempt(async () => { if ((await onOk(f)) !== false) d.close(); }).then(() => (b.disabled = false));
    };
    if (!d.open) d.showModal();
  }
  const buttons = (ok, close = "Cancel") => `<div class="mailbox__btns"><button type="button" class="btn btn--ghost btn--sm" data-close>${close}</button>${ok ? `<button type="submit" class="btn btn--primary btn--sm">${ok}</button>` : ""}</div>`;
  const demoNote = () => (TM.data.live ? "" : `<p class="mailbox__note">Demo: no email is really sent. The button only marks it as sent.</p>`);

  async function send(list, again) {
    let r;
    // refresh also after an error: some emails may already be out
    try { r = await TM.data.allocations.send(list, again, (n, all) => say(`${n} of ${all}…`)); }
    finally { await refresh(); }
    const name = (id) => (people.find((p) => p.id === id) || {}).name || "Somebody";
    if (r.failed.length) throw new Error(`${r.sent.length} sent, ${r.failed.length} not: ${r.failed.map((f) => `${name(f.id)} (${f.why})`).join(", ")}`);
    say(`${many(r.sent.length, "email", "emails")} ${TM.data.live ? "sent" : "marked as sent (demo)"}`, "success");
  }
  function previewOne(p) {
    const m = mail(p), bad = m.missing.length;
    dialog(`<form><h2>Email preview</h2>
      <div class="mailbox"><div><span class="muted">To</span> ${esc(m.to)}</div><div><span class="muted">Subject</span> <b>${esc(m.subject)}</b></div><div class="mailbox__body">${esc(m.body)}</div></div>
      ${bad ? `<p class="form-error">Can't be sent: ${esc(m.missing.join(", "))}.</p>` : demoNote()}
      ${buttons(bad ? "" : state(p) === "new" ? "Send" : "Send again", "Close")}</form>`, () => send([m], true));
  }
  function previewAll() {
    const all = people.filter((p) => state(p) !== "sent" && (!only || p.committee === only)).map((p) => ({ p, m: mail(p) }));
    const ok = all.filter((x) => !x.m.missing.length), bad = all.filter((x) => x.m.missing.length);
    const groups = [...new Set(ok.map((x) => x.p.committee))];
    dialog(`<form><h2>Send ${many(ok.length, "email", "emails")}?</h2>
      <div class="mailbox mailbox--list">${groups.map((c) => { const l = ok.filter((x) => x.p.committee === c); return `<p><b>${esc(c)} (${l.length}):</b> ${l.map((x) => esc(x.p.name)).join(", ")}</p>`; }).join("")}</div>
      ${bad.length ? `<p class="form-error">Left out: ${bad.map((x) => `${esc(x.p.name)} (${esc(x.m.missing.join(", "))})`).join("; ")}</p>` : ""}
      <p class="muted">Emails can't be taken back. Anyone who already got theirs is not in this list.</p>${demoNote()}
      ${buttons(ok.length ? `Send ${ok.length}` : "")}</form>`, () => send(ok.map((x) => x.m)));
  }

  function editPerson(p) {
    const r = p || { name: "", email: "", committee: only || codesOf()[0], role: "" };
    dialog(`<form><h2>${p ? "Edit delegate" : "Add a delegate"}</h2>
      ${r.guess ? `<p class="mailbox__note" style="margin:0 0 14px">Nobody applied as ${esc(r.name)}. This address is from the application of <b>${esc(r.guess)}</b>. If that is the same person, press Save.</p>` : ""}<div class="afields">
      <label class="efield"><span>Name and surname</span><input name="name" maxlength="80" required value="${esc(r.name)}"></label>
      <label class="efield"><span>Email</span><input name="email" maxlength="120" required value="${esc(r.email)}"></label>
      <label class="efield"><span>Committee</span><select name="committee">${codesOf().map((c) => `<option${c === r.committee ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label class="efield"><span>Allocation</span><input name="role" maxlength="80" required placeholder="e.g. South Africa" value="${esc(r.role)}"></label></div>
      ${p ? `<p class="muted" style="margin:14px 0 0">ID <b>${esc(p.code)}</b> <button type="button" class="btn btn--ghost btn--sm" data-newid>Give a new ID</button></p>` : ""}
      ${buttons("Save")}</form>`, async (f) => {
      const v = Object.fromEntries(["name", "email", "committee", "role"].map((k) => [k, tidy(f[k].value)]));
      if (!v.name || !v.role) { say("Fill in the name and the allocation.", "error"); return false; }
      if (!okEmail(v.email)) { say("This email address isn't right. Check the spelling.", "error"); return false; }
      const taken = people.find((x) => x !== p && x.committee === v.committee && key(x.role) === key(v.role));
      if (taken && !confirm(`${taken.name} already has ${v.role} in ${v.committee}. Save anyway?`)) return false;
      await TM.data.allocations.save([{ ...(p && { id: p.id }), ...v, guess: "" }]);
      await refresh();
      say(`${v.name} is saved`, "success");
    });
    const again = $("#mailDialog [data-newid]");
    if (again) again.onclick = () => {
      if (!confirm(`Give ${p.name} a new ID? The old one stops working, so they need a new email.`)) return;
      attempt(async () => { await TM.data.allocations.newCode(p.id); $("#mailDialog").close(); await refresh(); say(`${p.name} has a new ID`, "success"); });
    };
  }

  // ---------- Excel ----------
  const COL = { name: ["full name", "name", "name and surname", "name surname"], email: ["email", "e-mail", "email address"], role: ["placement", "allocation", "country", "representation", "role"], title: ["title"], code: ["id", "delegate id"] };
  async function readFile(file) {
    const XLSX = await TM.loadXlsx();
    let wb;
    try { wb = XLSX.read(await file.arrayBuffer()); } catch (e) { throw new Error("This file can't be read. Is it an Excel file?"); }
    for (const s of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[s], { header: 1, defval: "", raw: false });
      const h = rows.findIndex((r) => r.some((c) => COL.role.includes(key(c))) && r.some((c) => COL.name.includes(key(c))));
      if (h < 0) continue;
      const at = {};
      for (const k in COL) at[k] = rows[h].findIndex((c) => COL[k].includes(key(c)));
      const cell = (r, k) => (at[k] < 0 ? "" : tidy(r[at[k]]));
      return rows.slice(h + 1).map((r) => ({ name: cell(r, "name"), email: cell(r, "email"), role: cell(r, "role"), title: cell(r, "title"), code: cell(r, "code") && cell(r, "code").padStart(4, "0") }))
        .filter((r) => r.name && (at.title < 0 || r.title)); // no title: a heading like "Chairboard"
    }
    throw new Error("The file needs the columns Full name and Placement (or Country, or Representation).");
  }
  // what an upload would do, before anything is saved
  function plan(rows, committee) {
    const out = { save: [], fresh: 0, updated: 0, same: 0, noRole: [], team: [], noMail: [], guess: [], twice: [], other: [], badMail: [], sameRole: [], gone: [], badId: [] };
    const ids = new Map(people.map((p) => [p.code, key(p.name)]));
    const seen = new Map(), roles = new Map();
    const here = people.filter((p) => p.committee === committee);
    for (const r of rows) {
      const k = key(r.name);
      if (r.title && low(r.title) !== "delegate") { out.team.push(`${r.name} (${r.title})`); continue; }
      if (!r.role) { out.noRole.push(r.name); continue; }
      if (seen.has(k)) { out.twice.push(`${r.name} (${seen.get(k)}, not ${r.role})`); continue; }
      const else_ = people.find((p) => p.committee !== committee && key(p.name) === k);
      if (else_) { out.other.push(`${r.name} (${r.role} here, ${else_.role} in ${else_.committee})`); continue; }
      seen.set(k, r.role);
      const old = here.find((p) => key(p.name) === k);
      // an address in the file wins, then the one already in the list, then the application
      const m = r.email ? { email: r.email, guess: "" } : old && old.email ? { email: old.email, guess: old.guess || "" } : fromApplications(r.name);
      if (!m.email) out.noMail.push(r.name);
      else if (!okEmail(m.email)) out.badMail.push(`${r.name} (${m.email})`);
      else if (m.guess) out.guess.push(`${r.name} (applied as ${m.guess}?)`);
      if (roles.has(key(r.role))) out.sameRole.push(`${r.role}: ${roles.get(key(r.role))} and ${r.name}`);
      else roles.set(key(r.role), r.name);
      // an ID in the file is only for new people, and only if nobody has it
      if (r.code && (old ? old.code !== r.code : !/^\d{4}$/.test(r.code) || ids.has(r.code))) { out.badId.push(`${r.name} (${r.code})`); r.code = ""; }
      if (r.code) ids.set(r.code, k);
      if (old && old.name === r.name && old.email === m.email && old.role === r.role) { out.same++; continue; }
      out[old ? "updated" : "fresh"]++;
      out.save.push({ ...(old && { id: old.id }), name: r.name, ...m, role: r.role, committee, code: r.code });
    }
    out.gone = here.filter((p) => !seen.has(key(p.name))).map((p) => p.name);
    return out;
  }
  async function upload(file) {
    const rows = await readFile(file);
    if (!rows.length) throw new Error("There are no people in this file.");
    const guess = codesOf().find((c) => file.name.toUpperCase().includes(c.toUpperCase())) || "";
    const line = (title, list, cls = "") => (list.length ? `<p class="${cls}"><b>${title} (${list.length}):</b> ${list.map(esc).join(", ")}</p>` : "");
    const report = (c) => {
      if (!c) return `<p class="muted">Choose the committee first.</p>`;
      const x = plan(rows, c);
      return `<p><b>${x.fresh}</b> new, <b>${x.updated}</b> changed, <b>${x.same}</b> already in the list</p>
        ${line("Wrong email address, fix it before sending", x.badMail, "warn")}${line("No email address found", x.noMail, "warn")}${line("Similar name, check the address", x.guess, "warn")}${line("The ID in the file isn't used, they get or keep another one", x.badId, "warn")}${line("Same allocation twice", x.sameRole, "warn")}${line("Listed twice, the first row is used", x.twice, "warn")}
        ${line("Left out, already in another committee", x.other, "warn")}${line("Left out, no placement yet", x.noRole)}${line("Left out, not a delegate", x.team)}${line("In the list but not in this file, nothing happens to them", x.gone)}`;
    };
    dialog(`<form><h2>Add delegates from Excel</h2><p class="muted">${esc(file.name)}</p>
      <label class="efield" style="margin:12px 0"><span>Committee</span><select name="committee" required><option value="">Choose…</option>${codesOf().map((c) => `<option${c === guess ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <div class="mailbox mailbox--list" id="upReport">${report(guess)}</div>
      <p class="muted" style="margin-top:12px">No email is sent now. New people get the ID from the file, or a random one. Everyone else keeps theirs.</p>${buttons("Add to the list")}</form>`, async (f) => {
      const x = plan(rows, f.committee.value);
      if (x.save.length) await TM.data.allocations.save(x.save);
      show = "list";
      await refresh();
      say(x.save.length ? `${f.committee.value}: ${x.fresh} added, ${x.updated} changed` : "Nothing new in this file", "success");
    });
    const sel = $("#mailDialog select");
    sel.onchange = () => ($("#upReport").innerHTML = report(sel.value));
  }

  // ---------- drawing ----------
  const visible = () => people.filter((p) => (!only || p.committee === only) && (!q || [p.name, p.email, p.role, p.code].some((v) => low(v).includes(q))))
    .sort((a, b) => a.committee.localeCompare(b.committee) || a.name.localeCompare(b.name, "tr"));
  function drawList() {
    const waiting = people.filter((p) => state(p) !== "sent" && (!only || p.committee === only)).length;
    const list = visible();
    return `<div class="toolbar"><span class="muted">${people.length ? (waiting ? `${many(waiting, "email", "emails")} waiting${only ? ` in ${esc(only)}` : ""}.` : "Every email is sent.") : ""}</span><span class="toolbar__spacer"></span>
        <label class="btn btn--${people.length ? "ghost" : "primary"} btn--sm upload">Upload placement Excel<input type="file" accept=".xlsx,.xls,.csv" id="alUpload" hidden></label>
        <button class="btn btn--ghost btn--sm" data-add>Add one person</button>
        <button class="btn btn--ghost btn--sm" data-copy${people.length ? "" : " disabled"}>Copy list for Excel</button>
        <button class="btn btn--primary btn--sm" data-sendall${waiting ? "" : " disabled"}>Send waiting emails</button></div>
      ${!people.length ? `<div class="empty">Upload the placement Excel of each committee. It needs the columns <b>Full name</b> and <b>Placement</b> (or Country, or Representation). Email addresses are taken from the applications.</div>`
        : !list.length ? `<div class="empty">Nobody matches.</div>`
        : `<div class="apps"><table class="atable"><thead><tr><th>Name</th><th>Committee</th><th>Allocation</th><th>ID</th><th>Email address</th><th>Email</th><th></th></tr></thead><tbody>${list.map((p) => `
          <tr data-id="${esc(p.id)}"><td class="strong">${esc(p.name)}</td><td><span class="chip">${esc(p.committee)}</span></td><td>${esc(p.role)}</td><td><span class="code">${esc(p.code)}</span></td><td>${esc(p.email)}</td><td class="nowrap">${mailTag(p)}</td>
          <td class="nowrap"><button class="btn btn--ghost btn--sm" data-mail>Preview</button> <button class="btn btn--ghost btn--sm" data-edit>Edit</button> <button class="iconbtn" data-del aria-label="Remove ${esc(p.name)}" title="Remove">✕</button></td></tr>`).join("")}</tbody></table></div>`}`;
  }
  const mailPreview = () => `<div><span class="muted">Subject</span> <b>${esc(fill(template.subject, sample()))}</b></div><div class="mailbox__body">${esc(fill(template.body, sample()))}</div>`;
  const drawMessage = () => `
    <section class="eblock" data-tpl><header><div><h2>Allocation email</h2>
      <p class="muted">Every delegate gets this message. Words in [ ] are filled in for each person. Click one to add it:</p>
      <p class="phs">${Object.keys(TAG).map((k) => `<button type="button" class="ph" data-ph="${k}">[${TAG[k]}]</button>`).join(" ")}</p></div></header>
      <div class="tpl"><div>
        <label class="efield"><span>Subject</span><input name="subject" maxlength="150" value="${esc(template.subject)}"></label>
        <label class="efield" style="margin-top:12px"><span>Message</span><textarea name="body" rows="18" maxlength="5000">${esc(template.body)}</textarea></label>
        <div class="toolbar" style="margin:14px 0 0"><button class="btn btn--primary btn--sm" data-tplsave>Save email</button><button class="btn btn--ghost btn--sm" data-tplreset>Restore the original text</button></div></div>
        <div><p class="muted" style="margin:0 0 6px;font-size:.8rem">Preview with a sample person</p><div class="mailbox" data-preview>${mailPreview()}</div></div></div></section>
    <section class="eblock"><header><div><h2>Sending</h2><p class="muted">${mailUrl ? "An email account is connected. Send yourself a test first." : TM.data.live ? "No email account is connected yet, so nothing can be sent." : "Demo: nothing is really sent."}</p></div></header>
      <div class="afields">
        <label class="efield"><span>Link of the email script</span><input id="mailUrl" value="${esc(mailUrl)}" placeholder="https://script.google.com/…/exec"></label>
        <div><button class="btn btn--ghost btn--sm" data-urlsave>Save link</button></div>
        <label class="efield"><span>Send a test email to</span><input id="testTo" type="email" placeholder="your own address"></label>
        <div><button class="btn btn--primary btn--sm" data-test>Send test email</button></div></div></section>`;
  function draw() {
    if (!content || !template) return;
    $("#allocCount").textContent = people.length;
    $("#allocTabs").innerHTML = [["list", "Delegates"], ["mail", "Email text"]].map(([k, l]) => `<button type="button" data-view="${k}" class="${k === show ? "is-active" : ""}">${l}</button>`).join("");
    $("#allocSearch").hidden = $("#allocFilter").hidden = show === "mail";
    $("#allocFilter").innerHTML = `<option value="">All committees (${people.length})</option>` + codesOf().map((c) => `<option value="${esc(c)}"${c === only ? " selected" : ""}>${esc(c)} (${people.filter((p) => p.committee === c).length})</option>`).join("");
    if (show === "mail" && tplDirty && $("#allocBody [data-tpl]")) return; // don't wipe what is being typed
    $("#allocBody").innerHTML = show === "mail" ? drawMessage() : drawList();
  }

  // ---------- events ----------
  $("#allocTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-view]"); if (b) { show = b.dataset.view; draw(); } });
  $("#allocSearch").addEventListener("input", (e) => { q = low(e.target.value); draw(); });
  $("#allocFilter").addEventListener("change", (e) => { only = e.target.value; draw(); });
  $("#allocBody").addEventListener("change", (e) => {
    if (e.target.id !== "alUpload" || !e.target.files[0]) return;
    const f = e.target.files[0];
    e.target.value = "";
    attempt(() => upload(f));
  });
  $("#allocBody").addEventListener("click", (e) => {
    const on = (s) => e.target.closest(s);
    const mailReady = () => !tplDirty || (say("Save your email text first.", "error"), false);
    if (on("[data-sendall]")) return mailReady() && previewAll();
    if (on("[data-add]")) return editPerson();
    if (on("[data-copy]")) return attempt(copyList);
    if (on("[data-tplsave]")) return attempt(saveTemplate);
    if (on("[data-urlsave]")) return attempt(async () => { await TM.data.allocations.saveMailUrl($("#mailUrl").value.trim()); await refresh(); say("Link saved", "success"); });
    if (on("[data-test]")) return mailReady() && attempt(async () => {
      const to = tidy($("#testTo").value), b = $("#allocBody [data-test]");
      if (!okEmail(to)) throw new Error("This email address isn't right. Check the spelling.");
      b.disabled = true;
      try { await TM.data.allocations.sendTest(to, "[Test] " + fill(template.subject, sample()), fill(template.body, sample())); }
      finally { b.disabled = false; }
      say(TM.data.live ? "Test sent. Check your inbox and spam folder." : "Demo: no email is really sent", "success");
    });
    if (on("[data-tplreset]")) {
      if (!confirm("Put back the original email? Your own text is replaced.")) return;
      template = { ...window.TM_MAIL_TEMPLATE };
      tplDirty = true;
      $("#allocBody").innerHTML = drawMessage();
      return say("Original text is back. Press Save email to keep it.");
    }
    const ph = on("[data-ph]");
    if (ph) {
      const box = $("#allocBody textarea");
      box.focus();
      box.setRangeText(`[${TAG[ph.dataset.ph]}]`, box.selectionStart, box.selectionEnd, "end");
      return box.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const row = on("[data-id]"), p = row && people.find((x) => x.id === row.dataset.id);
    if (!p) return;
    if (on("[data-mail]")) return mailReady() && previewOne(p);
    if (on("[data-edit]")) return editPerson(p);
    if (on("[data-del]") && confirm(`Remove ${p.name} from the list? Their ID stops working.${p.sent ? " They already got their email." : ""}`))
      return attempt(async () => { await TM.data.allocations.remove(p.id); await refresh(); say(`${p.name} is removed`); });
  });
  $("#allocBody").addEventListener("input", (e) => {
    if (!e.target.closest("[data-tpl]")) return;
    tplDirty = true;
    template[e.target.name] = e.target.value;
    $("#allocBody [data-preview]").innerHTML = mailPreview();
  });
  async function saveTemplate() {
    const all = template.subject + "\n" + template.body;
    if (!template.subject.trim() || !template.body.trim()) throw new Error("The subject and the message can't be empty.");
    const bad = tagsIn(all).find((x) => !tagKey(x));
    if (bad) throw new Error(`There is no [${bad}]. Check the spelling.`);
    if (/[[\]]/.test(all.replace(TAG_RE, ""))) throw new Error("A [ or ] is missing somewhere.");
    await TM.data.allocations.saveTemplate(template);
    tplDirty = false;
    say("Email saved", "success");
  }
  async function copyList() {
    // a leading = + - @ must not become a formula in Excel
    const cell = (v) => { const s = tidy(v); return /^[=+\-@]/.test(s) ? "'" + s : s; };
    const rows = visible().map((p) => [cell(p.name), cell(p.committee), cell(p.role), "'" + p.code, cell(p.email)]);
    try { await navigator.clipboard.writeText([["Name", "Committee", "Allocation", "ID", "Email"], ...rows].map((r) => r.join("\t")).join("\n")); }
    catch (e) { throw new Error("Your browser blocked copying."); }
    say(`${many(rows.length, "person", "people")} copied. Paste them into Excel.`, "success");
  }
  addEventListener("beforeunload", (e) => { if (tplDirty) { e.preventDefault(); e.returnValue = ""; } });

  window.TM = window.TM || {};
  TM.allocations = { start: (c, list) => { content = c; apps = list || apps; return attempt(refresh); } };
})();
