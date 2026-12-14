/* Feather extras v2: History, Phrasebook and Settings panels.
   Built for the real Feather index.html (nav links #translate / #history / #phrases,
   gear button .settings). Load with:  <script src="extras.js" defer></script> */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const api = async (path, opts = {}) => {
    const res = await fetch("/api" + path, {
      headers: { "Content-Type": "application/json" }, ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (!res.ok) throw new Error(path + " -> " + res.status);
    return res.json();
  };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const when = ts => new Date(ts * 1000).toLocaleString();
  let settings = {};

  function speak(text, lang) {            // browser voice fallback for replaying saved items
    if (!("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang; u.rate = settings.speech_speed || 1;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }

  /* ---- style for the panels ---- */
  const css = document.createElement("style");
  css.textContent = `
    #feather-extras{background:#fff;color:#1F2A2E;border-radius:28px;padding:28px 32px;box-shadow:0 8px 30px rgba(31,42,46,.06)}
    #feather-extras h2{margin:0 0 6px;font:400 30px/1.2 Fraunces,Georgia,serif}
    #feather-extras button{border:1px solid #C9DCD9;background:#E3F1EF;color:#1B4A46;border-radius:999px;padding:6px 14px;font-size:13px}
    #feather-extras button:hover{background:#D5E9E6}
    #feather-extras input,#feather-extras select{padding:8px 12px;border:1px solid #C9DCD9;border-radius:12px;font:inherit}
    #feather-extras .row{border-top:1px solid #E3EAEA;padding:12px 0}
    #feather-extras .bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:12px 0}
    #feather-extras small{color:#5E7176}
    #feather-extras a{color:#2B7A74}
  `;
  document.head.appendChild(css);

  /* ---- panel lives inside the page, right under the header ---- */
  const panel = document.createElement("section");
  panel.id = "feather-extras";
  panel.hidden = true;
  const shell = $("main.shell") || document.body;
  const header = $("header.topbar");
  shell.insertBefore(panel, header ? header.nextSibling : shell.firstChild);

  // everything that belongs to the Translate screen
  const translateParts = () =>
    [".hero", ".language-bar", "#status", "#translate", ".audio-wrap", ".record-bar", ".hint"]
      .map(s => $(s)).filter(Boolean);

  function show(view) {
    const extra = view !== "translate";
    panel.hidden = !extra;
    translateParts().forEach(e => (e.hidden = extra));
    document.querySelectorAll("nav a").forEach(a => {
      const v = viewOf(a);
      a.classList.toggle("active", v === view);
    });
    if (view === "history") renderHistory();
    if (view === "phrasebook") renderPhrasebook();
    if (view === "settings") renderSettings();
  }

  /* ---------------- HISTORY ---------------- */
  async function renderHistory(q = "", favOnly = false) {
    panel.innerHTML = "<p>Loading…</p>";
    let items, st;
    try { [items, st] = await Promise.all([api(`/history?q=${encodeURIComponent(q)}&favorites=${favOnly}`), api("/stats")]); }
    catch (e) { panel.innerHTML = `<p>Could not load history (${esc(e.message)}).</p>`; return; }
    panel.innerHTML = `
      <h2>History</h2>
      <small>${st.total} translations${st.avg_latency_ms ? ` · average ${st.avg_latency_ms} ms` : ""}</small>
      <div class="bar">
        <input id="h-q" placeholder="Search…" value="${esc(q)}" style="flex:1;min-width:160px">
        <label><input type="checkbox" id="h-fav" ${favOnly ? "checked" : ""}> Favorites only</label>
        <a href="/api/history/export.csv" download>Export CSV</a>
        <button id="h-clear">Clear (keeps favorites)</button>
      </div>
      ${items.length ? "" : "<p>Nothing here yet. Make a translation and it will appear.</p>"}
      ${items.map(i => `
        <div class="row" data-id="${i.id}">
          <small>${when(i.ts)} · ${esc(i.src_lang)} → ${esc(i.tgt_lang)}${i.latency_ms ? ` · ${i.latency_ms} ms` : ""}</small>
          <div>${esc(i.src_text)}</div><strong>${esc(i.tgt_text)}</strong>
          <div class="bar">
            <button data-a="play">Play</button>
            <button data-a="fav">${i.favorite ? "Unfavorite" : "Favorite"}</button>
            <button data-a="save">Save to phrasebook</button>
            <button data-a="del">Delete</button>
          </div>
        </div>`).join("")}`;
    const redo = () => renderHistory($("#h-q").value, $("#h-fav").checked);
    $("#h-q").onchange = redo; $("#h-fav").onchange = redo;
    $("#h-clear").onclick = async () => { if (confirm("Delete all non-favorite history?")) { await api("/history", { method: "DELETE" }); redo(); } };
    panel.querySelectorAll("[data-a]").forEach(b => b.onclick = async () => {
      const id = b.closest("[data-id]").dataset.id, item = items.find(x => x.id == id);
      if (b.dataset.a === "play") return speak(item.tgt_text, item.tgt_lang);
      if (b.dataset.a === "save") { await api(`/history/${id}/to-phrasebook`, { method: "POST" }); b.textContent = "Saved"; return; }
      if (b.dataset.a === "fav") await api(`/history/${id}/favorite`, { method: "POST" });
      if (b.dataset.a === "del") await api(`/history/${id}`, { method: "DELETE" });
      redo();
    });
  }

  /* ---------------- PHRASEBOOK ---------------- */
  async function renderPhrasebook(cat = "") {
    panel.innerHTML = "<p>Loading…</p>";
    let data;
    try { data = await api("/phrases" + (cat ? `?category=${encodeURIComponent(cat)}` : "")); }
    catch (e) { panel.innerHTML = `<p>Could not load phrasebook (${esc(e.message)}).</p>`; return; }
    const { categories, items } = data;
    panel.innerHTML = `
      <h2>Phrasebook</h2>
      <div class="bar"><button data-c="">All</button>${categories.map(c => `<button data-c="${esc(c)}">${esc(c)}</button>`).join("")}</div>
      <div class="bar">
        <input id="p-src" placeholder="Phrase (your language)" style="flex:1;min-width:150px">
        <input id="p-tgt" placeholder="Translation" style="flex:1;min-width:150px">
        <input id="p-cat" placeholder="Category" style="width:130px">
        <button id="p-add">Add</button>
      </div>
      ${items.length ? "" : "<p>Empty. Save items from History, or add your own above.</p>"}
      ${items.map(p => `
        <div class="row" data-id="${p.id}">
          <small>${esc(p.category)} · used ${p.use_count}×</small>
          <div>${esc(p.src_text)}</div><strong style="font-size:1.25em">${esc(p.tgt_text)}</strong>
          <div class="bar"><button data-a="play">Play</button><button data-a="del">Delete</button></div>
        </div>`).join("")}`;
    panel.querySelectorAll("[data-c]").forEach(b => b.onclick = () => renderPhrasebook(b.dataset.c));
    $("#p-add").onclick = async () => {
      const src = $("#p-src").value.trim(), tgt = $("#p-tgt").value.trim();
      if (!src || !tgt) return;
      await api("/phrases", { method: "POST", body: { category: $("#p-cat").value.trim() || "General",
        src_lang: settings.default_from || "ta", tgt_lang: settings.default_to || "en", src_text: src, tgt_text: tgt } });
      renderPhrasebook(cat);
    };
    panel.querySelectorAll("[data-a]").forEach(b => b.onclick = async () => {
      const id = b.closest("[data-id]").dataset.id, p = items.find(x => x.id == id);
      if (b.dataset.a === "play") { speak(p.tgt_text, p.tgt_lang); api(`/phrases/${id}/use`, { method: "POST" }); }
      if (b.dataset.a === "del") { await api(`/phrases/${id}`, { method: "DELETE" }); renderPhrasebook(cat); }
    });
  }

  /* ---------------- SETTINGS ---------------- */
  async function renderSettings() {
    panel.innerHTML = "<p>Loading…</p>";
    try { settings = await api("/settings"); }
    catch (e) { panel.innerHTML = `<p>Could not load settings (${esc(e.message)}).</p>`; return; }
    const langs = [...document.querySelectorAll("#source option")].map(o => [o.value, o.textContent]);
    const langSel = (key) => langs.length
      ? `<select data-k="${key}">${langs.map(([v, t]) => `<option value="${esc(v)}" ${v === settings[key] ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`
      : `<input data-k="${key}" value="${esc(settings[key])}" size="6">`;
    const row = (label, html) => `<label class="row" style="display:flex;justify-content:space-between;align-items:center;gap:12px">${label}${html}</label>`;
    const chk = k => `<input type="checkbox" data-k="${k}" ${settings[k] ? "checked" : ""}>`;
    panel.innerHTML = `
      <h2>Settings</h2>
      ${row("I usually speak", langSel("default_from"))}
      ${row("Translate into", langSel("default_to"))}
      ${row("Tone", `<select data-k="tone">${["neutral","casual","formal","polite"].map(t => `<option ${t === settings.tone ? "selected" : ""}>${t}</option>`).join("")}</select>`)}
      ${row("Speech speed", `<input type="range" data-k="speech_speed" min="0.7" max="1.3" step="0.1" value="${settings.speech_speed}">`)}
      ${row("Auto-play translation", chk("auto_play"))}
      ${row("Save history", chk("save_history"))}
      ${row("Show Roman-script reading", chk("show_romanized"))}
      ${row("Double-check meaning (back-translate)", chk("back_check"))}
      <div class="bar"><button id="s-reset">Reset to defaults</button> <small id="s-msg"></small></div>`;
    panel.querySelectorAll("[data-k]").forEach(el => el.onchange = async () => {
      const v = el.type === "checkbox" ? el.checked : el.type === "range" ? +el.value : el.value.trim();
      settings = await api("/settings", { method: "PUT", body: { [el.dataset.k]: v } });
      $("#s-msg").textContent = "Saved ✓";
      applyDefaults();
    });
    $("#s-reset").onclick = async () => { await api("/settings", { method: "DELETE" }); renderSettings(); };
  }

  /* put saved default languages into the From/To dropdowns */
  function applyDefaults() {
    const s = $("#source"), t = $("#target");
    if (!s || !t || !settings.default_from) return;
    if ([...s.options].some(o => o.value === settings.default_from)) s.value = settings.default_from;
    if ([...t.options].some(o => o.value === settings.default_to)) t.value = settings.default_to;
    s.dispatchEvent(new Event("change")); t.dispatchEvent(new Event("change"));
  }

  /* ---- connect the nav links and the gear button ---- */
  function viewOf(el) {
    if (el.classList.contains("settings")) return "settings";
    const h = (el.getAttribute("href") || "").replace("#", "");
    return { translate: "translate", history: "history", phrases: "phrasebook" }[h] || null;
  }
  document.querySelectorAll("nav a, nav .settings").forEach(el => {
    const v = viewOf(el);
    if (!v) return;
    el.addEventListener("click", e => { e.preventDefault(); show(v); });
  });

  /* ---- public hook, called by index.html when a translation finishes ---- */
  window.FeatherExtras = {
    async onTranslated(d) {
      if (!d || !d.src_text || !d.tgt_text) return;
      try { await api("/history", { method: "POST", body: d }); }
      catch (e) { console.warn("history save failed", e); }
    },
    applyDefaults,
    get settings() { return settings; },
  };

  api("/settings").then(s => { settings = s; }).catch(() => {});
})();