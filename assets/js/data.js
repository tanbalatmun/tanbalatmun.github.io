/*
 * Data layer. The rest of the site only talks to TM.data — it never cares
 * whether we're in demo mode (browser storage) or live mode (Supabase).
 */
(function () {
  const cfg = window.TM_CONFIG || {};
  const LIVE = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);
  const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";

  const DEMO_CONTENT = "tm_demo_content";
  const DEMO_APPS = "tm_demo_applications";
  const DEMO_SESSION = "tm_demo_session";

  let clientPromise = null;
  function client() {
    if (!clientPromise) {
      clientPromise = new Promise((resolve, reject) => {
        const done = () => resolve(window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY));
        if (window.supabase) return done();
        const s = document.createElement("script");
        s.src = SUPABASE_CDN;
        s.onload = done;
        s.onerror = () => reject(new Error("Could not load Supabase"));
        document.head.appendChild(s);
      });
    }
    return clientPromise;
  }

  const clone = (o) => JSON.parse(JSON.stringify(o));

  // Fill in anything missing from saved content with the defaults,
  // so adding a new field to defaults.js never breaks an older database row.
  function withDefaults(saved, defaults) {
    if (Array.isArray(defaults)) return Array.isArray(saved) ? saved : clone(defaults);
    if (defaults && typeof defaults === "object") {
      const out = {};
      const src = saved && typeof saved === "object" ? saved : {};
      for (const k of Object.keys(defaults)) out[k] = withDefaults(src[k], defaults[k]);
      for (const k of Object.keys(src)) if (!(k in out)) out[k] = src[k];
      return out;
    }
    return saved === undefined || saved === null ? defaults : saved;
  }

  function readLocal(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function writeLocal(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  async function pbkdf2Hex(password, salt) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: 200000 },
      key,
      256
    );
    return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  let contentCache = null;

  window.TM = window.TM || {};
  TM.data = {
    live: LIVE,

    async getContent() {
      if (contentCache) return contentCache;
      let saved = null;
      if (LIVE) {
        try {
          const sb = await client();
          const { data, error } = await sb.from("site_content").select("data").eq("id", 1).maybeSingle();
          if (error) throw error;
          saved = data && data.data;
        } catch (e) {
          console.error("Could not load content, using defaults", e);
        }
      } else {
        saved = readLocal(DEMO_CONTENT, null);
      }
      contentCache = withDefaults(saved, window.TM_DEFAULT_CONTENT);
      return contentCache;
    },

    async saveContent(content) {
      if (LIVE) {
        const sb = await client();
        const { error } = await sb
          .from("site_content")
          .upsert({ id: 1, data: content, updated_at: new Date().toISOString() });
        if (error) throw error;
      } else {
        writeLocal(DEMO_CONTENT, content);
      }
      contentCache = clone(content);
    },

    defaultContent() {
      return clone(window.TM_DEFAULT_CONTENT);
    },

    async submitApplication(app) {
      if (LIVE) {
        const sb = await client();
        const { error } = await sb.from("applications").insert(app);
        if (error) throw error;
      } else {
        const apps = readLocal(DEMO_APPS, []);
        const id = apps.reduce((m, a) => Math.max(m, a.id), 0) + 1;
        apps.push({ id, created_at: new Date().toISOString(), ...app });
        writeLocal(DEMO_APPS, apps);
      }
    },

    async listApplications() {
      if (LIVE) {
        const sb = await client();
        const { data, error } = await sb.from("applications").select("*").order("created_at", { ascending: false });
        if (error) throw error;
        return data;
      }
      return readLocal(DEMO_APPS, []).slice().reverse();
    },

    corridor: (() => {
      const KEY = "tm_demo_corridor";
      const must = ({ data, error }) => { if (error) throw error; return data; };
      const rpc = async (name, args) => must(await (await client()).rpc(name, args));
      const TRIES = "tm_demo_corridor_tries";
      // the IDs from the allocation emails
      const codes = () => readLocal("tm_demo_allocations", []);
      // one extra ID for organizers to test with. Never write it in the code: the code is public.
      const ADMIN = "tm_demo_admin_id";
      const read = () => readLocal(KEY, []);
      const save = (x) => writeLocal(KEY, x);
      const one = (id, fn) => { const x = read(); const p = x.find((y) => y.id === id); if (p) fn(p); save(x); };
      return {
        // "" = fine, otherwise the reason it can't be posted
        check(text) {
          if (/(https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|me|tr)\b)/i.test(text)) return "Links aren't allowed.";
          if (/@\w{2,}/.test(text)) return "Social media accounts and emails aren't allowed.";
          if (/(\d[\s().-]*){9,}/.test(text)) return "Phone numbers aren't allowed.";
          return "";
        },
        async list() {
          if (LIVE) return (await rpc("corridor_list")).map((p) => ({ id: p.id, to: p.target, text: p.body, created_at: p.created_at }));
          // no names here: this is what visitors get
          return read().filter((p) => p.status === "live").sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map(({ id, to, text, created_at }) => ({ id, to, text, created_at }));
        },
        async post({ to, text, code, approveFirst, closed }) {
          const fail = (msg, keepCode) => Object.assign(new Error(msg), { keepCode });
          const problem = this.check(text);
          if (problem) throw fail(problem, true);
          // 5 wrong IDs = 10 minute lock, so IDs can't be guessed one by one
          const tries = readLocal(TRIES, { n: 0, until: 0 });
          if (Date.now() < tries.until) throw fail(`Too many wrong IDs. Try again in ${Math.ceil((tries.until - Date.now()) / 60000)} minutes.`);
          const wrong = (msg) => {
            const n = tries.n + 1;
            writeLocal(TRIES, n >= 5 ? { n: 0, until: Date.now() + 600000 } : { n, until: 0 });
            return fail(n >= 5 ? "Too many wrong IDs. Try again in 10 minutes." : msg);
          };
          if (LIVE) {
            // the database checks everything again, see supabase/database-update.sql
            let r;
            try { r = await rpc("corridor_post", { p_to: to, p_text: text, p_code: code }); }
            catch (e) { console.error(e); throw fail("No connection. Your message wasn't posted, try again.", true); }
            if (r.wrong) throw wrong(r.error);
            if (r.error) throw fail(r.error, r.keep);
            writeLocal(TRIES, { n: 0, until: 0 });
            return r.status;
          }
          const admin = readLocal(ADMIN, "");
          const who = admin && code === admin ? { id: "admin", name: "Admin ID", committee: "organizer", role: "test" } : codes().find((p) => p.code === code);
          if (closed && who && who.id !== "admin") throw wrong("The Corridor is closed.");
          if (!who) throw wrong("This ID isn't right. Check your allocation email.");
          writeLocal(TRIES, { n: 0, until: 0 });
          const x = read();
          if (who.id !== "admin" && x.some((p) => p.person === who.id && Date.now() - Date.parse(p.created_at) < 30000)) throw fail("Slow down! You can post again in 30 seconds.", true);
          const status = approveFirst ? "pending" : "live";
          x.push({ id: crypto.randomUUID(), to, text, person: who.id, name: who.name, cls: `${who.committee}, ${who.role}`, status, reports: [], cleared: false, created_at: new Date().toISOString() });
          save(x);
          return status;
        },
        // One report hides a post until an organizer looks. After "Put back", new reports are only listed.
        async report(id, reason) {
          if (LIVE) return void (await rpc("corridor_report", { p_id: id, p_reason: reason }));
          one(id, (p) => { p.reports.push({ reason, at: new Date().toISOString() }); if (!p.cleared) p.status = "reported"; });
        },
        async adminId() {
          if (!LIVE) return readLocal(ADMIN, "");
          const row = must(await (await client()).from("organizer_settings").select("value").eq("key", "admin_id").maybeSingle());
          return (row && row.value) || "";
        },
        // "" switches it off
        async setAdminId(code) {
          if (code && !/^\d{4}$/.test(code)) throw new Error("The Admin ID needs 4 digits.");
          if (code && (LIVE ? await TM.data.allocations.all() : codes()).some((p) => p.code === code)) throw new Error("A delegate already has this ID. Choose another one.");
          if (LIVE) must(await (await client()).from("organizer_settings").upsert({ key: "admin_id", value: code }));
          else writeLocal(ADMIN, code);
        },
        async all() {
          if (LIVE) return must(await (await client()).from("corridor_posts").select("*").order("created_at", { ascending: false })).map((p) => ({ ...p, to: p.target, text: p.body }));
          return read().sort((a, b) => b.created_at.localeCompare(a.created_at));
        },
        async setStatus(id, status) {
          if (LIVE) return void must(await (await client()).from("corridor_posts").update({ status, ...(status === "live" && { cleared: true }) }).eq("id", id));
          one(id, (p) => { p.status = status; if (status === "live") p.cleared = true; });
        },
        async remove(id) {
          if (LIVE) return void must(await (await client()).from("corridor_posts").delete().eq("id", id));
          save(read().filter((p) => p.id !== id));
        },
      };
    })(),

    async deleteApplication(id) {
      if (LIVE) {
        const sb = await client();
        const { error } = await sb.from("applications").delete().eq("id", id);
        if (error) throw error;
      } else {
        writeLocal(DEMO_APPS, readLocal(DEMO_APPS, []).filter((a) => a.id !== id));
      }
    },

    // ---- allocations, delegate IDs and the allocation email (organizers only) ----
    allocations: (() => {
      const KEY = "tm_demo_allocations", SETTINGS = "tm_demo_organizer_settings";
      const must = ({ data, error }) => { if (error) throw error; return data; };
      const read = async () => (LIVE ? must(await (await client()).from("allocations").select("*").order("created_at")) : readLocal(KEY, []));
      async function setting(key, value) {
        if (value === undefined) {
          if (!LIVE) return readLocal(SETTINGS, {})[key];
          const row = must(await (await client()).from("organizer_settings").select("value").eq("key", key).maybeSingle());
          return row ? row.value : undefined;
        }
        if (LIVE) must(await (await client()).from("organizer_settings").upsert({ key, value }));
        else writeLocal(SETTINGS, { ...readLocal(SETTINGS, {}), [key]: value });
      }
      // random, never used twice, and never an obvious one like 1111, 1234 or 2027
      const freshCode = (used) => {
        for (let i = 0; i < 100000; i++) {
          const c = String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, "0");
          if (!used.has(c) && !/^(\d)\1{3}$/.test(c) && !"01234567890 09876543210".includes(c) && !/^(19|20)/.test(c)) { used.add(c); return c; }
        }
        throw new Error("No free codes left.");
      };
      const usedCodes = async (x) => new Set([...x.map((p) => p.code), LIVE ? await setting("admin_id") : readLocal("tm_demo_admin_id", "")]);
      const okUrl = (u) => /^https:\/\/script\.google\.com\/[\w./-]+\/exec$/.test(u);
      // The script in the Google account. It checks the login token with the database before it sends.
      async function post(body) {
        const url = await setting("mail_url");
        if (!okUrl(url || "")) throw new Error("The email account isn't connected yet. See Allocations → Email text.");
        const { data } = await (await client()).auth.getSession();
        if (!data.session) throw new Error("Log in again first.");
        let out;
        // no Content-Type header: Google doesn't accept the extra check browsers do for JSON
        try { out = await (await fetch(url, { method: "POST", body: JSON.stringify({ token: data.session.access_token, ...body }) })).json(); }
        catch (e) { throw new Error("No clear answer from the email account. Press Refresh to see who got theirs before you try again."); }
        if (out.error) throw new Error(out.error);
        return out;
      }
      return {
        async all() { return read(); },
        // with an id: changes that person and keeps their code; without: adds them with a new one
        async save(list) {
          const x = await read(), used = await usedCodes(x);
          const rows = list.map(({ id, name, email, guess = "", committee, role, code }) => {
            const old = x.find((y) => y.id === id);
            return { id: old ? id : crypto.randomUUID(), name, email, guess, committee, role, code: old ? old.code : /^\d{4}$/.test(code || "") && !used.has(code) ? (used.add(code), code) : freshCode(used) };
          });
          if (LIVE) return void must(await (await client()).from("allocations").upsert(rows));
          rows.forEach((r) => { const p = x.find((y) => y.id === r.id); if (p) Object.assign(p, r); else x.push(r); });
          writeLocal(KEY, x);
        },
        async remove(id) {
          if (LIVE) must(await (await client()).from("allocations").delete().eq("id", id));
          else writeLocal(KEY, (await read()).filter((p) => p.id !== id));
        },
        async newCode(id) {
          const x = await read(), code = freshCode(await usedCodes(x));
          if (LIVE) return void must(await (await client()).from("allocations").update({ code }).eq("id", id));
          const p = x.find((y) => y.id === id);
          if (p) p.code = code;
          writeLocal(KEY, x);
        },
        async template() { return withDefaults(await setting("mail_template"), window.TM_MAIL_TEMPLATE); },
        async saveTemplate(t) { await setting("mail_template", t); },
        async mailUrl() { return (await setting("mail_url")) || ""; },
        async saveMailUrl(u) {
          if (u && !okUrl(u)) throw new Error("This isn't the right link. It starts with https://script.google.com/ and ends with /exec.");
          await setting("mail_url", u);
        },
        // Demo: only marks them as sent. again = also people who already have this exact email
        async send(list, again, progress) {
          if (!LIVE) {
            const x = await read(), at = new Date().toISOString();
            list.forEach((m) => { const p = x.find((y) => y.id === m.id); if (p) p.sent = { snapshot: m.snapshot, at }; });
            writeLocal(KEY, x);
            return { sent: list.map((m) => m.id), failed: [] };
          }
          const all = { sent: [], failed: [] };
          for (let i = 0; i < list.length; i += 20) {
            const r = await post({ again: !!again, mails: list.slice(i, i + 20).map(({ id, to, subject, body, snapshot }) => ({ id, to, subject, body, snapshot })) });
            all.sent.push(...r.sent);
            all.failed.push(...r.failed);
            if (progress) progress(Math.min(i + 20, list.length), list.length);
          }
          return all;
        },
        async sendTest(to, subject, body) { if (LIVE) await post({ test: true, mails: [{ to, subject, body }] }); },
      };
    })(),

    // ---- organizer login ----
    async signIn(password) {
      if (LIVE) {
        const sb = await client();
        const { error } = await sb.auth.signInWithPassword({ email: cfg.ORGANIZER_EMAIL, password });
        if (error) TM.data.lastAuthError = error.code || error.message;
        return !error;
      }
      const hash = await pbkdf2Hex(password, cfg.DEMO_PASSWORD_SALT);
      if (hash !== cfg.DEMO_PASSWORD_HASH) return false;
      sessionStorage.setItem(DEMO_SESSION, "1");
      return true;
    },

    async isSignedIn() {
      if (LIVE) {
        const sb = await client();
        const { data } = await sb.auth.getSession();
        return Boolean(data.session);
      }
      return sessionStorage.getItem(DEMO_SESSION) === "1";
    },

    async signOut() {
      if (LIVE) {
        const sb = await client();
        await sb.auth.signOut();
      } else {
        sessionStorage.removeItem(DEMO_SESSION);
      }
    },

    // Upload a file to a storage bucket; returns its public URL. Live mode only.
    async uploadFile(bucket, file, folder) {
      if (!LIVE) throw new Error("Uploading files needs the live database. In demo mode, paste a link instead.");
      const sb = await client();
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const dir = String(folder || "file").toLowerCase().replace(/[^a-z0-9-]/g, "-") || "file";
      const path = `${dir}/${Date.now()}-${safeName}`;
      const { error } = await sb.storage.from(bucket).upload(path, file, { upsert: false });
      if (error) throw error;
      return sb.storage.from(bucket).getPublicUrl(path).data.publicUrl;
    },
    uploadGuide(file, committeeId) { return TM.data.uploadFile("study-guides", file, committeeId); },
    uploadLogo(file, sponsorName) { return TM.data.uploadFile("sponsor-logos", file, sponsorName); },
    // Team photos share the public image bucket, in a "team-..." folder.
    uploadPhoto(file, personName) { return TM.data.uploadFile("sponsor-logos", file, "team-" + personName); },
  };
})();
