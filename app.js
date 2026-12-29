/* Lunchbox: plan lunches, and a snack check-in button. */
(() => {
  "use strict";

  const CFG = window.LUNCHBOX_CONFIG;
  const $ = (id) => document.getElementById(id);
  const DEMO = !CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY;

  // Tiny element builder: h("div", { className: "x", onclick }, "text", child)
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === "style") el.style.cssText = v;
      else if (k.startsWith("aria-") || k.startsWith("data-")) el.setAttribute(k, v);
      else el[k] = v;
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }

  // replaceChildren, skipping empty slots.
  const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));

  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === "x" ? r : (r & 3) | 8).toString(16);
      }));
  function localGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function localSet(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }
  function localDel(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } }

  // ---------- Data stores ----------
  // Tables: recipes, lunches, cravings, snack_options. Every row has a user_id.

  const LocalStore = {
    userId: "demo",
    async init() { return true; },
    key: (t) => "lunchbox-" + t,
    async list(t) { try { return JSON.parse(localStorage.getItem(this.key(t))) || []; } catch { return []; } },
    async upsert(t, rows) {
      const all = await this.list(t);
      for (const row of [].concat(rows)) {
        const i = all.findIndex((r) => r.id === row.id || (t === "lunches" && r.day === row.day));
        if (i >= 0) all[i] = { ...all[i], ...row, id: all[i].id }; else all.push(row);
      }
      localStorage.setItem(this.key(t), JSON.stringify(all));
    },
    async remove(t, ids) {
      const all = (await this.list(t)).filter((r) => !ids.includes(r.id));
      localStorage.setItem(this.key(t), JSON.stringify(all));
    },
    async signOut() {}
  };

  function makeSupabaseStore() {
    const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true }
    });
    const check = ({ data, error }) => { if (error) throw error; return data; };
    return {
      userId: null,
      async init() {
        const { data } = await sb.auth.getSession();
        this.userId = data.session?.user?.id || null;
        return !!this.userId;
      },
      async signIn(email, password) {
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        this.userId = data.user.id;
      },
      async list(t) { return check(await sb.from(t).select("*")); },
      async upsert(t, rows) {
        const list = [].concat(rows).map((r) => ({ ...r, user_id: this.userId }));
        const opts = t === "lunches" ? { onConflict: "user_id,day" } : undefined;
        check(await sb.from(t).upsert(list, opts));
      },
      async remove(t, ids) { if (ids.length) check(await sb.from(t).delete().in("id", ids)); },
      async signOut() { await sb.auth.signOut(); }
    };
  }

  const store = DEMO ? LocalStore : makeSupabaseStore();

  // ---------- State ----------

  let recipes = [], lunches = [], cravings = [], snacks = [];
  let view = localGet("lunchbox-view") || "lunches";
  let weekStart;
  let pickingDay = null;
  let editingRecipe = null;

  function setSync(state, title) {
    const el = $("sync");
    el.className = "sync " + state;
    el.title = title || state;
  }

  async function refresh() {
    try {
      [recipes, lunches, cravings, snacks] = await Promise.all(
        ["recipes", "lunches", "cravings", "snack_options"].map((t) => store.list(t)));
      setSync("ok", "Up to date");
    } catch (e) {
      setSync("err", "Could not load: " + e.message);
    }
    render();
  }

  async function save(table, rows, local) {
    local();
    render();
    try {
      await store.upsert(table, rows);
      setSync("ok", "Saved");
    } catch (e) {
      setSync("err", "Not saved: " + e.message);
      alert("Couldn't save that. Check your connection and try again.\n\n" + e.message);
      refresh();
    }
  }

  async function removeRows(table, ids, local) {
    local();
    render();
    try { await store.remove(table, ids); setSync("ok", "Saved"); }
    catch (e) { setSync("err", e.message); refresh(); }
  }

  // ---------- Dates ----------

  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromIso = (s) => new Date(s + "T00:00:00");
  const today = () => iso(new Date());
  function addDays(s, n) { const d = fromIso(s); d.setDate(d.getDate() + n); return iso(d); }
  function mondayOf(d) { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return iso(x); }
  const daysBetween = (a, b) => Math.round((fromIso(b) - fromIso(a)) / 86400000);
  const dayName = (s, style = "long") => fromIso(s).toLocaleDateString("en-GB", { weekday: style });
  const shortDate = (s) => fromIso(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const DAY_COLOURS = ["#1d6fe0", "#13823b", "#c2410c", "#7c3aed", "#be185d", "#0e7490", "#a16207"];

  function weekDays() {
    const n = CFG.INCLUDE_WEEKENDS ? 7 : 5;
    return Array.from({ length: n }, (_, i) => addDays(weekStart, i));
  }

  // ---------- Lunches ----------

  const QUICK = [
    { label: "Leftovers", emoji: "🍲" },
    { label: "Buying lunch", emoji: "🛒" },
    { label: "Eating out", emoji: "🍽️" },
    { label: "No lunch needed", emoji: "🚫" }
  ];
  const recipeById = (id) => recipes.find((r) => r.id === id);
  const lunchOn = (day) => lunches.find((l) => l.day === day);
  const isPlanned = (l) => !!l && (!!recipeById(l.recipe_id) || !!l.label);

  // Prep happens on the Sunday before the week. Past its fridge life, a portion needs freezing or a fresh batch.
  function fridgeWarning(day, recipe) {
    const prepDay = addDays(weekStart, -1);
    const age = daysBetween(prepDay, day);
    if (!recipe || age <= (recipe.keeps_days || 3)) return null;
    return recipe.freezes
      ? `Past its ${recipe.keeps_days}-day fridge life by now. Freeze this portion on prep day.`
      : `Past its ${recipe.keeps_days}-day fridge life by now, and it doesn't freeze. Make a fresh batch midweek.`;
  }

  function renderLunches() {
    const days = weekDays();
    const offset = daysBetween(mondayOf(new Date()), weekStart) / 7;
    $("weekTitle").textContent = offset === 0 ? "This week" : offset === 1 ? "Next week" : offset === -1 ? "Last week" : "w/c " + shortDate(weekStart);
    $("weekRange").textContent = `${shortDate(days[0])} – ${shortDate(days[days.length - 1])}`;

    const planned = days.filter((d) => isPlanned(lunchOn(d))).length;
    const eaten = days.filter((d) => lunchOn(d)?.eaten).length;
    fill($("weekStats"), 
      h("span", { className: "stat" + (planned === days.length ? " win" : "") }, h("b", {}, `${planned}/${days.length}`), "planned"),
      eaten ? h("span", { className: "stat win" }, h("b", {}, String(eaten)), "packed lunches eaten") : null
    );

    const t = today();
    fill($("days"), ...days.map((day) => {
      const l = lunchOn(day);
      const r = recipeById(l?.recipe_id);
      const label = r ? r.name : l?.label;
      const quick = QUICK.find((q) => q.label === l?.label);
      const warning = r ? fridgeWarning(day, r) : null;
      const canTick = isPlanned(l) && day <= t && !(quick && quick.label === "No lunch needed");
      const card = h("article", {
        className: "day" + (day === t ? " today" : "") + (day < t ? " past" : "") + (isPlanned(l) ? " planned" : ""),
        style: `--day:${DAY_COLOURS[(fromIso(day).getDay() + 6) % 7]}`,
        onclick: () => openPicker(day)
      },
        h("div", { className: "strip" }, h("span", {}, dayName(day) + (day === t ? " · today" : "")), h("span", {}, shortDate(day))),
        h("div", { className: "body" },
          h("div", { className: "meal" + (label ? "" : " empty") }, label ? (quick ? quick.emoji + " " : "") + label : "Tap to plan"),
          r ? h("div", { className: "tags" },
            r.freezes ? h("span", {}, "❄️ Freezes") : null,
            r.cool_bag ? h("span", {}, "🧊 Cool bag OK") : null) : null,
          warning ? h("div", { className: "warn" }, "⚠️ " + warning) : null
        ),
        canTick ? h("button", {
          className: "eat", "aria-pressed": String(!!l.eaten),
          "aria-label": l.eaten ? "Eaten" : "Mark as eaten",
          onclick: (e) => { e.stopPropagation(); setLunch(day, { eaten: !l.eaten }); }
        }, "✓") : null
      );
      return card;
    }));

    // Prep list: how many batches of each recipe this week needs.
    const counts = new Map();
    for (const d of days) {
      const r = recipeById(lunchOn(d)?.recipe_id);
      if (r) counts.set(r, [...(counts.get(r) || []), d]);
    }
    $("prepCard").hidden = !counts.size;
    fill($("prepList"), 
      h("p", { className: "hint" }, `Prep day: ${dayName(addDays(weekStart, -1))} ${shortDate(addDays(weekStart, -1))}`),
      ...[...counts].map(([r, ds]) => {
        const batches = Math.ceil(ds.length / (r.portions || 1));
        const spare = batches * (r.portions || 1) - ds.length;
        const freeze = ds.filter((d) => fridgeWarning(d, r) && r.freezes);
        return h("div", { className: "prep-item tap", onclick: () => openView(r, ds.length) },
          h("b", {}, `${r.name} × ${ds.length}`),
          h("span", {}, `${batches} batch${batches > 1 ? "es" : ""} (makes ${r.portions})` + (spare ? ` · ${spare} spare portion${spare > 1 ? "s" : ""}` : "")),
          h("span", {}, `Tap for quantities for ${ds.length}`),
          freeze.length ? h("span", {}, "❄️ Freeze for " + freeze.map((d) => dayName(d, "short")).join(", ")) : null);
      })
    );
    $("copyWeekBtn").hidden = days.some((d) => isPlanned(lunchOn(d)));
    $("clearWeekBtn").hidden = !days.some((d) => lunchOn(d));
  }

  function setLunch(day, fields) {
    const existing = lunchOn(day);
    const row = { id: existing?.id || uuid(), day, recipe_id: null, label: "", eaten: false, ...existing, ...fields };
    save("lunches", row, () => {
      lunches = lunches.filter((l) => l.day !== day).concat(row);
    });
  }

  function openPicker(day) {
    pickingDay = day;
    const l = lunchOn(day);
    $("pickerTitle").textContent = `${dayName(day)} ${shortDate(day)}`;
    const sorted = [...recipes].sort(byTime);
    fill($("pickerRecipes"), ...(sorted.length ? sorted.map((r) => h("button", {
      type: "button", className: "pick", "aria-current": String(l?.recipe_id === r.id),
      onclick: () => { setLunch(day, { recipe_id: r.id, label: "", eaten: false }); $("picker").close(); }
    }, h("b", {}, r.name), h("span", {}, recipeTags(r).join(" · "))))
      : [h("div", { className: "empty-state" }, "No recipes yet. Add some on the Recipes tab, or start with the starter recipes.",
          h("br"), h("button", { type: "button", className: "btn", style: "margin-top:10px", onclick: async () => { await addStarterRecipes(); openPicker(day); } }, "Add starter recipes"))]));
    fill($("pickerQuick"), ...QUICK.map((q) => h("button", {
      type: "button", "aria-current": String(!l?.recipe_id && l?.label === q.label),
      onclick: () => { setLunch(day, { recipe_id: null, label: q.label, eaten: false }); $("picker").close(); }
    }, `${q.emoji} ${q.label}`)));
    $("pickerClear").hidden = !l;
    if (!$("picker").open) $("picker").showModal();
  }

  function copyLastWeek() {
    const rows = [];
    for (const day of weekDays()) {
      if (isPlanned(lunchOn(day))) continue;
      const prev = lunchOn(addDays(day, -7));
      if (isPlanned(prev)) rows.push({ id: lunchOn(day)?.id || uuid(), day, recipe_id: prev.recipe_id || null, label: prev.label || "", eaten: false });
    }
    if (!rows.length) { alert("Nothing planned last week to copy."); return; }
    save("lunches", rows, () => {
      const days = rows.map((r) => r.day);
      lunches = lunches.filter((l) => !days.includes(l.day)).concat(rows);
    });
  }

  function clearWeek() {
    const ids = weekDays().map(lunchOn).filter(Boolean).map((l) => l.id);
    if (ids.length && confirm("Clear all lunches planned for this week?")) {
      removeRows("lunches", ids, () => { lunches = lunches.filter((l) => !ids.includes(l.id)); });
    }
  }

  // ---------- Recipes ----------

  // Time groups: quick lunches first.
  const TIME_GROUPS = [
    { id: "quick", label: "15 min or less", test: (m) => m != null && m <= 15 },
    { id: "mid", label: "16 to 30 min", test: (m) => m > 15 && m <= 30 },
    { id: "long", label: "Over 30 min", test: (m) => m > 30 },
    { id: "unknown", label: "Time not set", test: (m) => m == null }
  ];
  const timeGroup = (r) => TIME_GROUPS.find((g) => g.test(r.minutes ?? null));
  const byTime = (a, b) => (a.minutes ?? 9999) - (b.minutes ?? 9999) || a.name.localeCompare(b.name);
  let timeFilter = localGet("lunchbox-time") || "all";

  function recipeTags(r) {
    return [`Makes ${r.portions}`, r.minutes ? `⏱ ${r.minutes} min` : null, `Keeps ${r.keeps_days} day${r.keeps_days === 1 ? "" : "s"}`, r.freezes ? "❄️ Freezes" : null, r.cool_bag ? "🧊 Cool bag" : null].filter(Boolean);
  }

  function renderRecipes() {
    const days = weekDays();
    const chips = [{ id: "all", label: "All" }, ...TIME_GROUPS.slice(0, 3)];
    fill($("timeChips"), ...chips.map((c) => h("button", {
      type: "button", "aria-pressed": String(timeFilter === c.id),
      onclick: () => { timeFilter = c.id; localSet("lunchbox-time", c.id); renderRecipes(); }
    }, c.id === "quick" ? "⚡ " + c.label : c.label)));
    $("timeChips").hidden = !recipes.length;

    const card = (r) => {
      const n = days.filter((d) => lunchOn(d)?.recipe_id === r.id).length;
      return h("article", { className: "recipe " + timeGroup(r).id, onclick: () => openView(r) },
        h("div", { className: "name" }, r.name),
        h("div", { className: "tags" }, ...recipeTags(r).map((t) => h("span", {}, t)),
          n ? h("span", {}, `📅 ${n}× this week`) : null));
    };
    const groups = TIME_GROUPS
      .filter((g) => timeFilter === "all" || g.id === timeFilter)
      .map((g) => [g, recipes.filter((r) => timeGroup(r) === g).sort(byTime)])
      .filter(([, list]) => list.length);
    fill($("recipeList"), ...(groups.length ? groups.flatMap(([g, list]) => [
      h("h3", { className: "group-head" }, g.label, h("small", {}, `${list.length}`)), ...list.map(card)])
      : [h("div", { className: "empty-state" }, recipes.length
          ? "No recipes in this time group yet."
          : "No recipes yet. Tap + to add one, or start with a few simple batch-cook lunches.")]));
    $("starterRecipesBtn").hidden = recipes.length > 0;
  }

  function openRecipe(r) {
    editingRecipe = r;
    $("recipeTitle").textContent = r ? "Edit recipe" : "New recipe";
    $("rName").value = r?.name || "";
    $("rPortions").value = r?.portions || 4;
    $("rKeeps").value = r?.keeps_days || 3;
    $("rFreezes").checked = !!r?.freezes;
    $("rCoolBag").checked = !!r?.cool_bag;
    $("rIngredients").value = (r?.ingredients || []).join("\n");
    $("rMethod").value = (r?.method || []).join("\n");
    $("rNotes").value = r?.notes || "";
    $("rSource").value = r?.source_url || "";
    $("rMinutes").value = r?.minutes || "";
    $("recipeDelete").hidden = !r;
    $("recipeEditor").showModal();
    if (!r) $("rName").focus();
  }

  const lines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  const clampInt = (v, lo, hi, dflt) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };

  function saveRecipe() {
    const name = $("rName").value.trim();
    if (!name) return;
    const row = {
      id: editingRecipe?.id || uuid(),
      created_at: editingRecipe?.created_at || new Date().toISOString(),
      name,
      portions: clampInt($("rPortions").value, 1, 20, 4),
      keeps_days: clampInt($("rKeeps").value, 1, 7, 3),
      freezes: $("rFreezes").checked,
      cool_bag: $("rCoolBag").checked,
      ingredients: lines($("rIngredients").value),
      method: lines($("rMethod").value),
      notes: $("rNotes").value.trim(),
      source_url: safeUrl($("rSource").value.trim()),
      minutes: $("rMinutes").value ? clampInt($("rMinutes").value, 1, 600, null) : null
    };
    save("recipes", row, () => { recipes = recipes.filter((r) => r.id !== row.id).concat(row); });
  }

  // ---------- Recipe card + portion scaling ----------

  const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : "");
  const FRACS = { "½": 1 / 2, "¼": 1 / 4, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 1 / 8 };
  // A quantity: "1 1/2", "1/2", "1½", "½", "1.5" or "250".
  const QTY = /(?:(\d+)\s+)?(\d+)\/(\d+)|(\d+(?:\.\d+)?)?\s?([½¼¾⅓⅔⅛])|(\d+(?:\.\d+)?)/g;

  function niceNumber(v, unit) {
    if (/^(g|ml)\b/i.test(unit)) {            // grams and millilitres
      if (v >= 100) return String(Math.round(v / 10) * 10);
      if (v >= 20) return String(Math.round(v / 5) * 5);
      return String(Math.round(v * 2) / 2);
    }
    if (/^(kg|l|litre|liter)/i.test(unit)) return String(Math.round(v * 10) / 10);
    // Everything else (eggs, tins, tsp, tbsp, cups): nearest quarter, as a fraction.
    const q = Math.max(0.25, Math.round(v * 4) / 4);
    const whole = Math.floor(q), part = q - whole;
    const frac = { 0.25: "¼", 0.5: "½", 0.75: "¾" }[part] || "";
    return (whole ? String(whole) : "") + frac;
  }

  // Returns the line split into plain text and scaled quantities.
  function scaleLine(line, f) {
    const out = [];
    let last = 0, m;
    QTY.lastIndex = 0;
    while ((m = QTY.exec(line))) {
      const before = line.slice(0, m.index), after = line.slice(m.index + m[0].length);
      // Leave sizes and temperatures alone: "2 x 400g tins" scales the 2, not the 400.
      if (/[x×]\s*$/i.test(before) || /mark\s*$/i.test(before) || /^\s*(°|%|cm\b|mm\b|inch|in\b|")/i.test(after)) continue;
      let v;
      if (m[3]) v = (m[1] ? +m[1] : 0) + +m[2] / +m[3];
      else if (m[5]) v = (m[4] ? +m[4] : 0) + FRACS[m[5]];
      else v = +m[6];
      if (m.index > last) out.push(line.slice(last, m.index));
      const lead = m[0].match(/^\s*/)[0];
      out.push(lead, h("span", { className: "q" }, niceNumber(v * f, after.trim())));
      last = m.index + m[0].length;
    }
    out.push(line.slice(last));
    return out;
  }

  let viewing = null, viewCount = 4;

  function openView(r, count) {
    viewing = r;
    viewCount = count || r.portions || 4;
    $("vName").textContent = r.name;
    fill($("vTags"), ...recipeTags(r).slice(1).map((t) => h("span", {}, t)));
    fill($("vMethod"), ...(r.method || []).map((x) => h("li", {}, x)));
    $("vNotes").textContent = r.notes || "";
    $("vNotes").hidden = !r.notes;
    $("vSource").hidden = !safeUrl(r.source_url || "");
    if (r.source_url) $("vSource").href = safeUrl(r.source_url);
    renderView();
    if (!$("recipeView").open) $("recipeView").showModal();
  }

  function renderView() {
    const r = viewing, base = r.portions || 1, f = viewCount / base;
    $("vCount").textContent = String(viewCount);
    $("vMinus").disabled = viewCount <= 1;
    $("vScaleNote").textContent = f === 1 ? `As written (makes ${base})` : `Scaled from ${base} portions (×${Math.round(f * 100) / 100})`;
    const ings = r.ingredients || [];
    fill($("vIngredients"), ...(ings.length ? ings.map((x) => h("li", {}, scaleLine(x, f)))
      : [h("li", {}, "No ingredients added yet.")]));
  }

  function deleteRecipe() {
    const r = editingRecipe;
    if (!r || !confirm(`Delete "${r.name}"? Days planned with it will be cleared.`)) return;
    $("recipeEditor").close();
    removeRows("recipes", [r.id], () => {
      recipes = recipes.filter((x) => x.id !== r.id);
      lunches = lunches.map((l) => (l.recipe_id === r.id ? { ...l, recipe_id: null } : l));
    });
  }

  async function addStarterRecipes() {
    const have = new Set(recipes.map((r) => r.name.toLowerCase()));
    const now = new Date().toISOString();
    const rows = (window.LUNCHBOX_STARTER_RECIPES || [])
      .filter((r) => !have.has(r.name.toLowerCase()))
      .map((r) => ({ id: uuid(), created_at: now, notes: "", ...r }));
    if (rows.length) await save("recipes", rows, () => { recipes = recipes.concat(rows); });
  }

  // ---------- Shopping list ----------
  // Built from this week's planned recipes, in whole batches (matching the prep list).

  const UNITS = "kg|g|ml|l|litres?|liters?|tsp|tbsp|tins?|cans?|cloves?|cups?|packs?|packets?|bags?|bunch(?:es)?|handfuls?|slices?";
  const LEAD = new RegExp(`^\\s*(\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?\\s?[½¼¾⅓⅔⅛]|[½¼¾⅓⅔⅛]|\\d+(?:\\.\\d+)?)(\\s*)(?:(${UNITS})\\b)?\\s*(.*)$`, "i");
  const CUPBOARD = /\b(salt|pepper|oil|paprika|cumin|chilli powder|chilli flakes|oregano|soy sauce|spices?|stock cubes?|vinegar|herbs|seasoning|mustard|honey|sugar|flour|cinnamon|turmeric|curry powder)\b/i;
  const METRIC = /^(g|kg|ml|l)$/i;
  const SPOONS = /^(tsp|tbsp|cups?)$/i;

  function parseQty(q) {
    q = q.trim();
    let m;
    if ((m = q.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + m[2] / m[3];
    if ((m = q.match(/^(\d+)\/(\d+)$/))) return m[1] / m[2];
    if ((m = q.match(/^(\d+(?:\.\d+)?)?\s?([½¼¾⅓⅔⅛])$/))) return (m[1] ? +m[1] : 0) + FRACS[m[2]];
    return +q;
  }
  const unitKey = (u) => { u = (u || "").toLowerCase(); if (/^(l|litres?|liters?)$/.test(u)) return "l"; return u.replace(/(es|s)$/, (x) => (u === "tbsp" ? x : "")); };
  const shopKey = () => "lunchbox-shop-" + weekStart;
  function shopState() { try { return { ticked: [], extras: [], ...JSON.parse(localGet(shopKey())) }; } catch { return { ticked: [], extras: [] }; } }
  function saveShopState(st) { localSet(shopKey(), JSON.stringify(st)); }

  // "2 peppers" -> "pepper", so "1 pepper" and "2 peppers" add up. Works on the last word
  // before any "(", "," or " or " ("red onions" -> "red onion").
  function onHead(name, fn) {
    const m = name.match(/^(.*?)(\s*(?:\(|,|\bor\b).*)?$/);
    return m[1].replace(/(\w+)$/, fn) + (m[2] || "");
  }
  const singular = (name) => onHead(name, (w) => (/\w{3,}s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w));
  const plural = (name) => onHead(name, (w) => (/s$/.test(w) ? w : /(x|ch|sh)$/.test(w) ? w + "es" : w + "s"));

  function buildShopping() {
    const need = new Map();                      // recipe -> portions needed this week
    for (const d of weekDays()) {
      const r = recipeById(lunchOn(d)?.recipe_id);
      if (r) need.set(r, (need.get(r) || 0) + 1);
    }
    const items = new Map();                     // key -> { text parts, sources }
    const add = (key, make, src, cupboard) => {
      const it = items.get(key) || { key, cupboard, sources: new Set(), ...make() };
      it.sources.add(src);
      items.set(key, it);
      return it;
    };
    for (const [r, n] of need) {
      const f = Math.ceil(n / (r.portions || 1));   // whole batches
      const src = r.name;
      for (const raw of r.ingredients || []) {
        const line = raw.trim();
        const m = line.match(LEAD);
        const unit = m?.[3] || "";
        const name = m?.[4] || "";
        const cupboard = CUPBOARD.test(line) && (!m || /^(tsp|tbsp)$/i.test(unit));
        if (m && name && !/\d/.test(name)) {
          // Simple "250g rice" style line: add up across recipes.
          const key = "q:" + unitKey(unit) + "|" + singular(name).toLowerCase();
          const it = add(key, () => ({ total: 0, unit, sep: m[2], name: unit ? name : singular(name) }), src, cupboard);
          it.total += parseQty(m[1]) * f;
        } else {
          const text = scaleLine(line, f).map((x) => (typeof x === "string" ? x : x.textContent)).join("");
          add("t:" + text.toLowerCase(), () => ({ text }), src, cupboard);
        }
      }
    }
    const list = [...items.values()].map((it) => ({
      ...it,
      label: it.text || (niceNumber(SPOONS.test(it.unit) || METRIC.test(it.unit) || /^(kg|l|litres?|liters?)$/i.test(it.unit) ? it.total : Math.ceil(it.total - 0.01), it.unit) + (it.unit ? (METRIC.test(it.unit) && !it.sep ? "" : " ") + it.unit : "") + " " + (!it.unit && Math.ceil(it.total - 0.01) > 1 ? plural(it.name) : it.name)),
      sources: [...it.sources]
    }));
    list.sort((a, b) => (a.name || a.text).localeCompare(b.name || b.text));
    return { need, buy: list.filter((i) => !i.cupboard), cupboard: list.filter((i) => i.cupboard) };
  }

  function renderShop() {
    const days = weekDays();
    $("shopRange").textContent = `${shortDate(days[0])} – ${shortDate(days[days.length - 1])}`;
    const { need, buy, cupboard } = buildShopping();
    const st = shopState();
    const ticked = new Set(st.ticked);

    const row = (key, label, sub, removable) => {
      const box = h("input", { type: "checkbox", checked: ticked.has(key), "aria-label": label });
      const el = h("label", { className: "shop-item" + (ticked.has(key) ? " got" : "") },
        box, h("span", { className: "txt" }, h("b", {}, label), sub ? h("small", {}, sub) : null),
        removable ? h("button", { type: "button", className: "x", "aria-label": "Remove " + label, onclick: (e) => {
          e.preventDefault();
          const s2 = shopState(); s2.extras = s2.extras.filter((x) => "x:" + x.id !== key); s2.ticked = s2.ticked.filter((k) => k !== key);
          saveShopState(s2); renderShop();
        } }, "×") : null);
      box.onchange = () => {
        const s2 = shopState();
        s2.ticked = box.checked ? [...new Set([...s2.ticked, key])] : s2.ticked.filter((k) => k !== key);
        saveShopState(s2); renderShop();
      };
      return el;
    };
    const forText = (it) => "for " + it.sources.join(", ");
    const group = (title, hint, rows) => rows.length ? h("section", { className: "shop-group" }, h("h3", {}, title), hint ? h("p", { className: "hint" }, hint) : null, ...rows) : null;

    const recipeHint = [...need].map(([r, n]) => {
      const batches = Math.ceil(n / (r.portions || 1)), spare = batches * (r.portions || 1) - n;
      return `${r.name}: ${batches > 1 ? batches + " batches" : "1 batch"} for ${n} lunch${n > 1 ? "es" : ""}` + (spare ? ` (${spare} spare${r.freezes ? " to freeze" : ""})` : "");
    }).join(" · ");
    const extras = st.extras.map((x) => row("x:" + x.id, x.name, null, true));
    const snackRows = [...snacks].sort((a, b) => a.name.localeCompare(b.name)).map((x) => row("s:" + x.id, x.name, null, false));
    const all = [...buy, ...cupboard].map((i) => i.key).concat(st.extras.map((x) => "x:" + x.id));
    const got = all.filter((k) => ticked.has(k)).length;

    fill($("shopStats"),
      all.length ? h("span", { className: "stat" + (got === all.length ? " win" : "") }, h("b", {}, `${got}/${all.length}`), "in the trolley") : null);
    fill($("shopList"),
      need.size ? null : h("div", { className: "empty-state" }, "No recipes planned for this week yet. Plan some lunches and your shopping list builds itself.",
        h("br"), h("button", { type: "button", className: "btn", style: "margin-top:10px", onclick: () => switchView("lunches") }, "Plan lunches")),
      group("🛒 To buy", need.size ? recipeHint : null, buy.map((i) => row(i.key, i.label, forText(i)))),
      group("🫙 Check the cupboard", "Oils, spices and sauces. You probably have these.", cupboard.map((i) => row(i.key, i.label, forText(i)))),
      group("➕ Extras", null, extras),
      group("🍎 Planned snacks", "Only if you're running low.", snackRows),
      h("p", { className: "hint", style: "text-align:center" }, "💡 Eat before you shop, and stick to the list."));
    $("clearTicksBtn").hidden = !ticked.size;
    $("shareShopBtn").hidden = !all.length;
  }

  function addShopItem() {
    const name = $("newShopItem").value.trim();
    if (!name) return;
    const st = shopState();
    st.extras.push({ id: uuid(), name });
    saveShopState(st);
    $("newShopItem").value = "";
    renderShop();
  }

  async function shareShop() {
    const { buy, cupboard } = buildShopping();
    const st = shopState(), ticked = new Set(st.ticked);
    const lines = (list) => list.filter((i) => !ticked.has(i.key)).map((i) => "• " + i.label);
    const extras = st.extras.filter((x) => !ticked.has("x:" + x.id)).map((x) => "• " + x.name);
    const text = [`Shopping, w/c ${shortDate(weekStart)}`, "", ...lines(buy), ...extras,
      ...(cupboard.length ? ["", "Check the cupboard:", ...lines(cupboard)] : [])].join("\n");
    try {
      if (navigator.share) await navigator.share({ title: "Shopping list", text });
      else { await navigator.clipboard.writeText(text); alert("Shopping list copied. Paste it anywhere."); }
    } catch (e) {
      if (e.name !== "AbortError") { try { await navigator.clipboard.writeText(text); alert("Shopping list copied."); } catch { alert(text); } }
    }
  }

  // ---------- Craving tips ----------

  const TIPS = window.LUNCHBOX_CRAVING_TIPS || [];
  let tipOffset = 0;
  function renderTip() {
    if (!TIPS.length) return;
    const dayNo = Math.floor(fromIso(today()) / 86400000);
    const t = TIPS[(((dayNo + tipOffset) % TIPS.length) + TIPS.length) % TIPS.length];
    fill($("tipBody"), h("b", {}, t.title), h("p", {}, t.body));
  }
  function openAllTips() {
    fill($("allTips"), ...TIPS.map((t) => h("div", {}, h("b", {}, t.title), h("p", {}, t.body))));
    $("tipsDialog").showModal();
  }

  // ---------- Snacks ----------

  const FEELINGS = {
    hungry:   { emoji: "🍽️", name: "Actually hungry" },
    bored:    { emoji: "🥱", name: "Bored",    tip: "Boredom wants something to do, not food.", ideas: "Walk round the block, make a cup of tea, put a podcast on, or tidy one small thing." },
    stressed: { emoji: "😣", name: "Stressed", tip: "Stress makes food feel like relief.", ideas: "Five slow breaths (in for 4, out for 6), step outside for a minute, or message someone." },
    tired:    { emoji: "😴", name: "Tired",    tip: "Tired cravings are your body asking for energy.", ideas: "Big glass of water, fresh air, or rest your eyes for 10 minutes. If it's late, bed might be the answer." },
    habit:    { emoji: "🔁", name: "Habit",    tip: "Same time, same place, same snack?", ideas: "Change one thing: move to another room, brush your teeth, or chew some gum." },
    saw:      { emoji: "👀", name: "Saw something", tip: "Seeing food makes us want it.", ideas: "Put it out of sight and move away from it while the timer runs." },
    other:    { emoji: "🤷", name: "Not sure", tip: "That's fine. Not every craving has a reason.", ideas: "Water first, then give it a few minutes." }
  };
  const OUTCOMES = { passed: "Passed", planned: "Planned snack", other: "Had something" };
  const FLOW_KEY = "lunchbox-flow";
  let flow = null;          // { step, feeling, endAt }
  let ticker = null;

  function loadFlow() { try { return JSON.parse(localGet(FLOW_KEY)); } catch { return null; } }
  function storeFlow() { if (flow && flow.step === "wait") localSet(FLOW_KEY, JSON.stringify(flow)); else localDel(FLOW_KEY); }

  function weekCravings() {
    const start = fromIso(mondayOf(new Date())).toISOString();
    return cravings.filter((c) => c.at >= start);
  }

  function renderSnacks() {
    const wk = weekCravings();
    const passed = wk.filter((c) => c.outcome === "passed").length;
    const planned = wk.filter((c) => c.outcome === "planned").length;
    fill($("snackStats"), 
      h("span", { className: "stat" }, h("b", {}, String(wk.length)), "check-ins this week"),
      passed ? h("span", { className: "stat win" }, h("b", {}, String(passed)), "ridden out 💪") : null,
      planned ? h("span", { className: "stat accent" }, h("b", {}, String(planned)), "planned snacks") : null
    );

    // Patterns once there's enough to go on.
    const ins = insights();
    $("insights").hidden = !ins.length;
    fill($("insightList"), ...ins.map((t) => h("li", {}, t)));

    // Resume a check-in left mid-timer.
    const saved = loadFlow();
    $("resumeBtn").hidden = !saved;
    if (saved) {
      const left = Math.max(0, saved.endAt - Date.now());
      $("resumeBtn").textContent = left ? `⏳ Check-in running · ${fmt(left)} left` : "⏳ Your wait is up. Finish the check-in";
    }

    fill($("snackList"), ...[...snacks].sort((a, b) => a.name.localeCompare(b.name)).map((s) =>
      h("li", {}, h("span", {}, s.name), h("button", { className: "x", "aria-label": "Remove " + s.name,
        onclick: () => removeRows("snack_options", [s.id], () => { snacks = snacks.filter((x) => x.id !== s.id); }) }, "×"))));
    $("suggestSnacksBtn").hidden = snacks.length > 0;

    const recent = [...cravings].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);
    fill($("cravingLog"), ...(recent.length ? recent.map((c) => {
      const f = FEELINGS[c.feeling] || FEELINGS.other;
      return h("li", {},
        h("span", { className: "what" }, `${f.emoji} ${f.name}` + (c.snack ? ` · ${c.snack}` : "")),
        h("span", { className: "badge " + c.outcome }, OUTCOMES[c.outcome] || c.outcome),
        h("span", { className: "when" }, when(c.at)),
        h("button", { className: "x", "aria-label": "Delete check-in",
          onclick: () => confirm("Delete this check-in?") && removeRows("cravings", [c.id], () => { cravings = cravings.filter((x) => x.id !== c.id); }) }, "×"));
    }) : [h("li", {}, h("span", { className: "what" }, "No check-ins yet. Next time you fancy a snack, tap the big button first."))]));
  }

  function when(at) {
    const d = new Date(at);
    const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const day = iso(d) === today() ? "Today" : iso(d) === addDays(today(), -1) ? "Yesterday" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    return `${day} ${time}`;
  }

  function insights() {
    if (cravings.length < 5) return [];
    const out = [];
    const notHungry = cravings.filter((c) => c.feeling !== "hungry");
    const tally = {};
    for (const c of notHungry) tally[c.feeling] = (tally[c.feeling] || 0) + 1;
    const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
    if (top) out.push(`Most cravings come from feeling ${(FEELINGS[top[0]] || FEELINGS.other).name.toLowerCase()} (${Math.round((top[1] / cravings.length) * 100)}% of check-ins).`);
    const hours = Array(24).fill(0);
    for (const c of cravings) hours[new Date(c.at).getHours()]++;
    const peak = hours.indexOf(Math.max(...hours));
    if (hours[peak] >= 2) {
      const label = (x) => new Date(2000, 0, 1, x).toLocaleTimeString("en-GB", { hour: "numeric", hour12: true }).replace(" ", "");
      out.push(`Your busiest time is ${label(peak)}–${label((peak + 1) % 24)}. Plan a snack for then, so it's on your terms.`);
    }
    const waited = notHungry.filter((c) => c.outcome !== "open");
    if (waited.length >= 3) {
      const pct = Math.round((waited.filter((c) => c.outcome === "passed").length / waited.length) * 100);
      out.push(`When it wasn't hunger, ${pct}% of cravings passed once you waited.`);
    }
    return out;
  }

  const fmt = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };

  function startFlow() {
    flow = loadFlow() || { step: "feeling" };
    $("snackFlow").showModal();
    renderFlow();
  }

  function closeFlow() {
    clearInterval(ticker);
    storeFlow();
    if ($("snackFlow").open) $("snackFlow").close();
    flow = null;
    renderSnacks();
  }

  function logCraving(outcome, snack) {
    const row = { id: uuid(), at: new Date().toISOString(), feeling: flow.feeling || "other", outcome, snack: snack || "", note: "" };
    save("cravings", row, () => { cravings = cravings.concat(row); });
    flow = { ...flow, step: "done", outcome };
    storeFlow();
    renderFlow();
  }

  function snackChoices() {
    const list = [...snacks].sort((a, b) => a.name.localeCompare(b.name));
    return h("div", { className: "choices" },
      ...list.map((s) => h("button", { type: "button", className: "choice", onclick: () => logCraving("planned", s.name) }, h("span", { className: "emoji" }, "🍎"), s.name)),
      list.length ? null : h("p", { className: "hint" }, "No planned snacks yet. Add a few on the Snacks tab so there's always an easy option."),
      h("button", { type: "button", className: "choice", onclick: () => { flow.step = "other"; renderFlow(); } }, h("span", { className: "emoji" }, "📝"), "Something else"));
  }

  function renderFlow() {
    clearInterval(ticker);
    const sheet = $("snackSheet");
    const f = FEELINGS[flow.feeling];
    const close = h("button", { type: "button", onclick: closeFlow }, flow.step === "done" ? "Done" : "Close");
    const actions = (...btns) => h("div", { className: "actions" }, h("span", { className: "spacer" }), ...btns);

    if (flow.step === "feeling") {
      fill(sheet, 
        h("h2", {}, "What's going on?"),
        h("p", { className: "hint" }, "No wrong answers. Just notice it."),
        h("div", { className: "feelings" }, ...Object.entries(FEELINGS).map(([k, v]) =>
          h("button", { type: "button", onclick: () => {
            flow.feeling = k;
            if (k === "hungry") flow.step = "choose";
            else { flow.step = "wait"; flow.endAt = Date.now() + CFG.CRAVING_WAIT_MINUTES * 60000; }
            storeFlow(); renderFlow();
          } }, h("span", { className: "emoji" }, v.emoji), v.name))),
        actions(close));
      return;
    }

    if (flow.step === "wait") {
      const total = CFG.CRAVING_WAIT_MINUTES * 60000;
      const ideas = (window.LUNCHBOX_FEELING_IDEAS || {})[flow.feeling] || [f.ideas];
      if (flow.idea == null) flow.idea = Math.floor(Math.random() * ideas.length);
      const ideaText = h("span", {}, "👉 " + ideas[flow.idea % ideas.length]);
      const tipBox = h("div", { className: "tip" }, h("b", {}, f.tip), h("span", {}, "💧 Drink a glass of water first."), ideaText,
        ideas.length > 1 ? h("button", { type: "button", className: "btn quiet idea-btn", onclick: () => {
          flow.idea = (flow.idea + 1) % ideas.length; storeFlow();
          ideaText.textContent = "👉 " + ideas[flow.idea];
        } }, "Another idea") : null);
      const C = 2 * Math.PI * 80;
      const ring = h("div", { className: "timer" });
      ring.innerHTML = `<svg viewBox="0 0 190 190" aria-hidden="true"><circle class="track" cx="95" cy="95" r="80"/><circle class="ring" cx="95" cy="95" r="80" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>`;
      const time = h("div", { className: "time", role: "timer" });
      ring.append(time);
      const still = h("button", { type: "button", className: "choice", onclick: () => { flow.step = "choose"; storeFlow(); renderFlow(); } },
        h("span", { className: "emoji" }, "🍎"), "Still want something");
      const tick = () => {
        const left = Math.max(0, flow.endAt - Date.now());
        time.textContent = left ? fmt(left) : "Done";
        ring.querySelector(".ring").setAttribute("stroke-dashoffset", String(C * (1 - left / total)));
        still.lastChild.textContent = left ? "Still want something" : "Time's up. Still want something?";
        if (!left) clearInterval(ticker);
      };
      fill(sheet, 
        h("h2", {}, `${f.emoji} ${f.name}`),
        tipBox,
        ring,
        h("p", { className: "hint", style: "text-align:center" }, `Give it ${CFG.CRAVING_WAIT_MINUTES} minutes. You can leave the app, and the timer keeps going.`),
        h("div", { className: "choices" },
          h("button", { type: "button", className: "choice good", onclick: () => logCraving("passed") }, h("span", { className: "emoji" }, "🎉"), "It's passed"),
          still),
        actions(close));
      tick();
      ticker = setInterval(tick, 1000);
      return;
    }

    if (flow.step === "choose") {
      fill(sheet, 
        h("h2", {}, flow.feeling === "hungry" ? "Then eat something" : "OK, no problem"),
        h("p", { className: "hint" }, flow.feeling === "hungry"
          ? "Real hunger is fine. Pick one of your planned snacks. That's the plan working."
          : "Pick a planned snack, so it's a choice rather than a grab."),
        snackChoices(),
        actions(close));
      return;
    }

    if (flow.step === "other") {
      const input = h("input", { maxLength: 80, placeholder: "What did you have? (optional)" });
      fill(sheet, 
        h("h2", {}, "Something else"),
        h("p", { className: "hint" }, "Totally fine. Logging it honestly is what helps you spot patterns."),
        input,
        actions(close, h("button", { type: "button", className: "primary", onclick: () => logCraving("other", input.value.trim()) }, "Log it")));
      input.focus();
      return;
    }

    // Done
    const msg = {
      passed: ["🎉", "Nice one. That's a craving ridden out."],
      planned: ["👍", "A planned snack. That's the plan working, not a slip."],
      other: ["💛", "Logged. No guilt. Every check-in teaches you something."]
    }[flow.outcome] || ["👍", "Logged."];
    fill(sheet, h("div", { className: "cheer" }, h("div", { className: "emoji" }, msg[0]), h("h2", {}, msg[1])), actions(close));
  }

  function addSnack(name) {
    name = name.trim();
    if (!name || snacks.some((s) => s.name.toLowerCase() === name.toLowerCase())) return;
    const row = { id: uuid(), name, created_at: new Date().toISOString() };
    save("snack_options", row, () => { snacks = snacks.concat(row); });
  }

  function addSnackIdeas() {
    const now = new Date().toISOString();
    const rows = (window.LUNCHBOX_SNACK_IDEAS || []).map((name) => ({ id: uuid(), name, created_at: now }));
    save("snack_options", rows, () => { snacks = snacks.concat(rows); });
  }

  // ---------- Views ----------

  function switchView(v) {
    view = v; localSet("lunchbox-view", view); render(); window.scrollTo(0, 0);
  }

  function render() {
    for (const v of ["lunches", "snacks", "shop", "recipes"]) $("view-" + v).hidden = v !== view;
    for (const b of $("tabbar").children) b.setAttribute("aria-current", String(b.dataset.view === view));
    $("addRecipeBtn").hidden = view !== "recipes";
    if (view === "lunches") renderLunches();
    if (view === "snacks") { renderSnacks(); renderTip(); }
    if (view === "recipes") renderRecipes();
    if (view === "shop") renderShop();
  }

  function wire() {
    weekStart = mondayOf(new Date());
    $("appName").textContent = CFG.APP_NAME || "Lunchbox";
    document.title = CFG.APP_NAME || "Lunchbox";
    for (const b of $("tabbar").children) b.onclick = () => switchView(b.dataset.view);
    $("shopPrev").onclick = () => { weekStart = addDays(weekStart, -7); render(); };
    $("shopNext").onclick = () => { weekStart = addDays(weekStart, 7); render(); };
    $("addShopBtn").onclick = addShopItem;
    $("newShopItem").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); addShopItem(); } };
    $("shareShopBtn").onclick = shareShop;
    $("clearTicksBtn").onclick = () => { const st = shopState(); st.ticked = []; saveShopState(st); renderShop(); };
    $("nextTipBtn").onclick = () => { tipOffset++; renderTip(); };
    $("allTipsBtn").onclick = openAllTips;
    $("closeTipsBtn").onclick = () => $("tipsDialog").close();

    $("prevWeek").onclick = () => { weekStart = addDays(weekStart, -7); render(); };
    $("nextWeek").onclick = () => { weekStart = addDays(weekStart, 7); render(); };
    $("copyWeekBtn").onclick = copyLastWeek;
    $("clearWeekBtn").onclick = clearWeek;
    $("pickerClose").onclick = () => $("picker").close();
    $("pickerClear").onclick = () => {
      const l = lunchOn(pickingDay);
      $("picker").close();
      if (l) removeRows("lunches", [l.id], () => { lunches = lunches.filter((x) => x.id !== l.id); });
    };

    $("addRecipeBtn").onclick = () => openRecipe(null);
    $("starterRecipesBtn").onclick = addStarterRecipes;
    $("vMinus").onclick = () => { viewCount = Math.max(1, viewCount - 1); renderView(); };
    $("vPlus").onclick = () => { viewCount = Math.min(40, viewCount + 1); renderView(); };
    $("vClose").onclick = () => $("recipeView").close();
    $("vEdit").onclick = () => { $("recipeView").close(); openRecipe(viewing); };
    $("recipeCancel").onclick = () => $("recipeEditor").close();
    $("recipeDelete").onclick = deleteRecipe;
    $("recipeForm").onsubmit = (e) => { e.preventDefault(); saveRecipe(); $("recipeEditor").close(); };

    $("snackBtn").onclick = startFlow;
    $("resumeBtn").onclick = startFlow;
    $("snackFlow").addEventListener("close", () => { clearInterval(ticker); if (flow) { storeFlow(); flow = null; renderSnacks(); } });
    $("addSnackBtn").onclick = () => { addSnack($("newSnack").value); $("newSnack").value = ""; };
    $("newSnack").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("addSnackBtn").click(); } };
    $("suggestSnacksBtn").onclick = addSnackIdeas;

    $("menuBtn").onclick = () => $("menu").showModal();
    $("closeMenuBtn").onclick = () => $("menu").close();
    $("signOutBtn").hidden = DEMO;
    $("signOutBtn").onclick = async () => { await store.signOut(); location.reload(); };

    document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("app").hidden) refresh(); });

    $("loginForm").onsubmit = async (e) => {
      e.preventDefault();
      $("loginError").textContent = "";
      try {
        await store.signIn($("loginEmail").value.trim(), $("loginPassword").value);
        start();
      } catch (err) {
        $("loginError").textContent = "Sign-in failed: " + err.message;
      }
    };
  }

  async function start() {
    $("login").hidden = true;
    $("app").hidden = false;
    $("tabbar").hidden = false;
    await refresh();
  }

  async function boot() {
    wire();
    $("demoBanner").hidden = !DEMO;
    if (await store.init()) start();
    else { $("login").hidden = false; setSync("", "Signed out"); }
  }

  if ("serviceWorker" in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register("sw.js").then((reg) => reg.update()).catch(() => {});
  }
  boot();
})();
