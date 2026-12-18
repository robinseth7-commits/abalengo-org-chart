(function () {
  "use strict";

  const API = window.ORG_API || "";
  const T = window.OrgTree;
  const L = window.OrgLayout;
  const $ = id => document.getElementById(id);

  const viewport = $("chart-viewport");
  const content = $("chart-content");
  const scaleEl = $("chart-scale");
  const svg = $("connectors");
  const mainEl = document.querySelector("main");
  const profileView = $("profile-view");
  const searchBox = $("search");
  const results = $("search-results");

  let people = [];
  let bySlug = {};
  const collapsed = new Set();
  let zoom = 1;
  let editingEnabled = true;
  let measuredHeights = {};
  let lastLayout = null;
  let suppressClick = false;
  let profileSlug = null;
  let editorState = null;
  let confirmAction = null;
  let toastTimer = null;
  let renderTimer = null;

  // ---------- helpers ----------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const nodeOf = x => (typeof x === "string" ? bySlug[x] : x);
  const kids = s => (T.childrenOf(people, s) || []).map(nodeOf).filter(Boolean);
  const direct = s => T.directCount(people, s);
  const initials = n =>
    String(n || "").split(/\s+/).filter(Boolean).slice(0, 2)
      .map(w => w[0].toUpperCase()).join("");

  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  async function api(method, path, body) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      // text/plain avoids a CORS preflight, which Apps Script cannot answer.
      opts.headers["Content-Type"] = "text/plain;charset=utf-8";
      opts.body = JSON.stringify(body);
    }
    const key = window.ORG_API_KEY || "";
    const url = API + path + (key ? (path.indexOf("?") >= 0 ? "&" : "?") + "key=" + encodeURIComponent(key) : "");
    const r = await fetch(url, opts);
    let data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    if (!r.ok) {
      throw new Error((data && (data.error || data.message)) || "Request failed (" + r.status + ")");
    }
    return data;
  }

  function photoEl(n) {
    if (n.avatar) {
      const i = el("img");
      i.src = n.avatar;
      i.alt = n.name;
      i.draggable = false;
      if (n.avatarPosition) i.style.objectPosition = n.avatarPosition;
      return i;
    }
    return el("div", "medallion", initials(n.name));
  }

  // ---------- data ----------
  function indexPeople() {
    bySlug = {};
    people.forEach(p => { bySlug[p.slug] = p; });
  }

  function renderFunctions() {
    const list = $("function-list");
    list.textContent = "";
    const fns = people.filter(p => p.kind === "function");
    fns.forEach(f => list.appendChild(el("li", "", f.name + " — " + f.role)));
    $("system-functions").hidden = fns.length === 0;
  }

  async function load() {
    try {
      const d = await api("GET", "/api/people");
      if (!d || !Array.isArray(d.people)) throw new Error("Bad data");
      people = d.people;
      editingEnabled = true;
      let t = d.dataAsOf ? new Date(d.dataAsOf) : new Date();
      if (isNaN(t)) t = new Date();
      $("data-stamp").textContent = "Data as of " + t.toLocaleString();
      const w = d.syncWarning;
      $("sync-warning").hidden = !w;
      if (typeof w === "string") $("sync-warning").textContent = w;
    } catch (e) {
      people = (window.ORG_SEED || []).map(n => Object.assign({}, n));
      editingEnabled = false;
      // Static/read-only mode (e.g. the GitHub Pages viewing copy): the seed
      // data IS the chart. No "offline" banner and no seed-data stamp — the
      // page must not look broken (Robin's instruction, 18 Dec 2026).
      $("data-stamp").textContent = "";
    }
    // Surface data-integrity problems instead of silently dropping nodes
    // (fix by Eve, 15 Dec 2026): validate() errors show in the sync warning.
    try {
      const errs = T.validate(people) || [];
      if (errs.length) {
        const wEl = $("sync-warning");
        const prior = wEl.hidden ? "" : wEl.textContent + " ";
        wEl.textContent = prior + "Data problems: " + errs.join("; ");
        wEl.hidden = false;
      }
    } catch (e) { /* validation must never break loading */ }
    indexPeople();
    $("add-btn").hidden = !editingEnabled;
    $("refresh-btn").hidden = !editingEnabled;
    renderFunctions();
  }

  function refreshView() {
    // Always re-render the chart after a mutation (spec §9.3: counts, colours
    // and connectors recompute on save), then refresh the profile if one is
    // open. Fix applied by Eve, 15 Dec 2026: previously the chart stayed
    // stale behind an open profile until the user went back.
    render();
    if (profileSlug) {
      if (bySlug[profileSlug]) openProfile(profileSlug);
      else closeProfile();
    }
  }

  async function mutate(fn) {
    try {
      await fn();
    } catch (e) {
      toast(e.message || "Request failed");
      return false;
    }
    await load();
    refreshView();
    return true;
  }

  const putPerson = (slug, body) =>
    api("PUT", "/api/people/" + encodeURIComponent(slug), body);

  // ---------- render ----------
  function render(second) {
    const vw = Math.min(viewport.clientWidth, 1440);
    const columns = clamp(Math.floor(vw / zoom / 300), 1, 5);
    const stackApex = vw / zoom < 560;
    const res = L.compute(people, T, {
      collapsed, heights: measuredHeights, columns, stackApex
    });
    lastLayout = res;
    content.style.width = res.width + "px";
    content.style.height = res.height + "px";
    scaleEl.style.transformOrigin = "0 0";
    scaleEl.style.transform = "scale(" + zoom + ")";
    viewport.style.height = (res.height * zoom) + "px";

    svg.textContent = "";
    svg.setAttribute("width", res.width);
    svg.setAttribute("height", res.height);
    res.paths.forEach(p => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", p.d);
      path.setAttribute("class", p.cls || "");
      path.setAttribute("data-from", p.from);
      path.setAttribute("data-to", p.to);
      svg.appendChild(path);
    });

    content.querySelectorAll(".card").forEach(c => c.remove());
    const frag = document.createDocumentFragment();
    const used = {};
    res.placements.forEach((pl, slug) => {
      const n = bySlug[slug];
      if (!n) return;
      used[slug] = pl.height != null ? pl.height : pl.h;
      frag.appendChild(buildCard(n, pl));
    });
    content.appendChild(frag);

    content.querySelectorAll(".card-name, .card-role").forEach(e => {
      let fs = e.classList.contains("card-name") ? 14 : 12;
      while (e.scrollWidth > e.clientWidth && fs > 10) {
        fs--;
        e.style.fontSize = fs + "px";
      }
      if (e.scrollWidth > e.clientWidth) e.style.whiteSpace = "normal";
    });

    let changed = false;
    content.querySelectorAll(".card").forEach(c => {
      const h = c.offsetHeight;
      const slug = c.dataset.slug;
      if (h && Math.abs(h - (used[slug] || 0)) > 1) {
        measuredHeights[slug] = h;
        changed = true;
      }
    });
    if (changed && !second) render(true);
  }

  function buildCard(n, pl) {
    const slug = n.slug;
    const card = el("div", "card branch-" + T.branchOf(people, slug));
    if (!n.reportsTo) card.classList.add("apex");
    if (n.kind === "planned") card.classList.add("planned");
    else if (n.kind !== "person") card.classList.add("entity");
    card.dataset.slug = slug;
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.style.left = pl.x + "px";
    card.style.top = pl.y + "px";
    card.style.width = (pl.width != null ? pl.width : pl.w) + "px";

    const ph = el("div", "card-photo");
    ph.appendChild(photoEl(n));
    card.appendChild(ph);
    const tx = el("div", "card-text");
    tx.appendChild(el("div", "card-name", n.name));
    tx.appendChild(el("div", "card-role", n.role));
    card.appendChild(tx);
    card.appendChild(el("span", "badge-cum", T.cumulativeCount(people, slug)));
    const dc = direct(slug);
    if (dc > 0 || n.vision) {
      // Bottom chip row (spec §7.4 + §8.1: the Vision tab lives "in its chip
      // row"). In flow, under the photo/name row — so the tab always gets its
      // natural width and the chip can never overlap the role text. (Fix,
      // 18 Dec 2026: the tab was an in-flow item of the main flex row and got
      // squeezed to ~31px, spilling the word "Vision" out of its green box.)
      const row = el("div", "chip-row");
      if (n.vision) row.appendChild(el("button", "vision-tab", "Vision"));
      if (dc > 0) {
        row.appendChild(el("button", "chip", dc + (collapsed.has(slug) ? " ▸" : " ▾")));
      }
      card.appendChild(row);
    }
    return card;
  }

  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => { if (!profileSlug) render(); }, 150);
  }

  // ---------- card events ----------
  function activateCard(slug) {
    if (suppressClick) { suppressClick = false; return; }
    if (direct(slug) > 0 && collapsed.has(slug)) {
      collapsed.delete(slug);
      render();
    } else {
      openProfile(slug);
    }
  }

  content.addEventListener("click", e => {
    const card = e.target.closest(".card");
    if (!card) return;
    const slug = card.dataset.slug;
    if (suppressClick) { suppressClick = false; return; }
    if (e.target.closest(".chip")) {
      if (collapsed.has(slug)) collapsed.delete(slug);
      else collapsed.add(slug);
      render();
    } else if (e.target.closest(".vision-tab")) {
      openVision(bySlug[slug]);
    } else {
      activateCard(slug);
    }
  });

  content.addEventListener("keydown", e => {
    if ((e.key === "Enter" || e.key === " ") && e.target.classList &&
        e.target.classList.contains("card")) {
      e.preventDefault();
      activateCard(e.target.dataset.slug);
    }
  });

  // ---------- drag & drop ----------
  let drag = null;

  content.addEventListener("pointerdown", e => {
    if (e.pointerType !== "mouse" || e.button !== 0 || !editingEnabled) return;
    if (e.target.closest("button")) return;
    const card = e.target.closest(".card");
    if (!card) return;
    drag = { slug: card.dataset.slug, x: e.clientX, y: e.clientY,
             active: false, ghost: null, target: null, targetEl: null };
  });

  document.addEventListener("pointermove", e => {
    if (!drag) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) <= 6) return;
      drag.active = true;
      drag.ghost = el("div", "drag-ghost", bySlug[drag.slug].name);
      drag.ghost.style.position = "fixed";
      drag.ghost.style.pointerEvents = "none";
      drag.ghost.style.zIndex = 1000;
      document.body.appendChild(drag.ghost);
    }
    const sel = window.getSelection && window.getSelection();
    if (sel) sel.removeAllRanges();
    drag.ghost.style.left = (e.clientX + 12) + "px";
    drag.ghost.style.top = (e.clientY + 12) + "px";
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const tc = under && under.closest(".card");
    if (drag.targetEl && drag.targetEl !== tc) drag.targetEl.classList.remove("drop-target");
    drag.targetEl = tc || null;
    drag.target = tc ? tc.dataset.slug : null;
    if (tc && drag.target !== drag.slug) tc.classList.add("drop-target");
  });

  function endDrag(e) {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.active) return;
    if (d.ghost) d.ghost.remove();
    if (d.targetEl) d.targetEl.classList.remove("drop-target");
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 60);
    if (e.type === "pointercancel") return;
    if (d.target && d.target !== d.slug) {
      const r = T.canReparent(people, d.slug, d.target);
      if (r && r.ok) mutate(() => putPerson(d.slug, { reportsTo: d.target }));
      else toast((r && r.reason) || "Cannot move there");
    }
  }
  document.addEventListener("pointerup", endDrag);
  document.addEventListener("pointercancel", endDrag);

  // ---------- zoom ----------
  function zoomTo(z, live) {
    zoom = clamp(z, 0.35, 2.5);
    $("zoom-pct").textContent = Math.round(zoom * 100) + "%";
    if (live && lastLayout) {
      scaleEl.style.transform = "scale(" + zoom + ")";
      viewport.style.height = (lastLayout.height * zoom) + "px";
      scheduleRender();
    } else {
      render();
    }
  }
  const applyZoom = () => zoomTo(zoom);

  $("zoom-in").addEventListener("click", () => { zoom *= 1.2; applyZoom(); });
  $("zoom-out").addEventListener("click", () => { zoom /= 1.2; applyZoom(); });
  $("zoom-reset").addEventListener("click", () => { zoom = 1; applyZoom(); });

  viewport.style.touchAction = "pan-x pan-y";
  viewport.addEventListener("wheel", e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    zoomTo(zoom * (e.deltaY < 0 ? 1.08 : 0.92), true);
  }, { passive: false });

  const ptrs = new Map();
  let pinch = null;
  const pinchDist = () => {
    const v = Array.from(ptrs.values());
    return Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y) || 1;
  };
  viewport.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse") return;
    if (ptrs.size >= 2) { ptrs.clear(); pinch = null; }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) pinch = { d: pinchDist(), z: zoom };
  });
  viewport.addEventListener("pointermove", e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && ptrs.size === 2) zoomTo(pinch.z * pinchDist() / pinch.d, true);
  });
  const pinchEnd = e => {
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
  };
  viewport.addEventListener("pointerup", pinchEnd);
  viewport.addEventListener("pointercancel", pinchEnd);

  let gestureStart = 1;
  viewport.addEventListener("gesturestart", e => {
    e.preventDefault();
    gestureStart = zoom;
  });
  viewport.addEventListener("gesturechange", e => {
    e.preventDefault();
    zoomTo(gestureStart * e.scale, true);
  });

  // ---------- profile ----------
  function linkBtn(n) {
    const b = el("button", "profile-link", n.name);
    b.type = "button";
    b.dataset.slug = n.slug;
    return b;
  }
  function field(label, child, cls) {
    const d = el("div", "profile-field" + (cls ? " " + cls : ""));
    d.appendChild(el("h3", "", label));
    d.appendChild(typeof child === "string" ? el("p", "", child) : child);
    return d;
  }
  function linkList(nodes) {
    const d = el("div", "profile-links");
    if (!nodes.length) return el("p", "", "None");
    nodes.forEach(n => d.appendChild(linkBtn(n)));
    return d;
  }

  function openProfile(slug) {
    const n = bySlug[slug];
    if (!n) return;
    profileSlug = slug;
    mainEl.style.display = "none";
    profileView.hidden = false;
    const body = $("profile-body");
    body.textContent = "";
    // Header row (photo + name/role/status) — the .profile-header wrapper is
    // what the profile CSS was written for; without it the photo <img> had no
    // sizing rule at all and rendered at natural size (1600px) over the text
    // (fix, 18 Dec 2026).
    const header = el("div", "profile-header");
    const ph = el("div", "profile-photo");
    ph.appendChild(photoEl(n));
    header.appendChild(ph);
    const htx = el("div", "profile-headtext");
    htx.appendChild(el("h2", "", n.name));
    htx.appendChild(el("p", "profile-role", n.role));
    if (n.status) htx.appendChild(el("p", "profile-status", "Status: " + n.status));
    header.appendChild(htx);
    body.appendChild(header);

    const boss = n.reportsTo && bySlug[n.reportsTo];
    body.appendChild(field("Reports to", boss ? linkList([boss]) : "None (top of chart)"));
    const dotted = n.dottedReportsTo && bySlug[n.dottedReportsTo];
    if (dotted) {
      const p = el("p", "", "Also works closely with: ");
      p.appendChild(linkBtn(dotted));
      body.appendChild(p);
    }
    body.appendChild(field("Direct reports", linkList(kids(slug))));
    if (has(n, "focus") && n.focus) body.appendChild(field("Focus", n.focus));
    if (has(n, "intro") && n.intro) body.appendChild(field("Intro", n.intro));
    if (has(n, "voice") && n.voice) body.appendChild(field("Voice", n.voice));
    if (n.vision) body.appendChild(field("Vision", n.vision, "vision-field"));
    if (slug === "abalengo-group") {
      const members = Array.from(T.abalengoMembers(people) || []).map(nodeOf)
        .filter(m => m && m.slug !== slug);
      body.appendChild(field("Membership", linkList(members)));
    }
    $("profile-edit").hidden = !editingEnabled;
    $("profile-delete").hidden = !editingEnabled || !n.reportsTo;
    window.scrollTo(0, 0);
  }

  function closeProfile() {
    profileSlug = null;
    profileView.hidden = true;
    mainEl.style.display = "";
    render();
  }

  $("profile-back").addEventListener("click", closeProfile);
  $("profile-body").addEventListener("click", e => {
    const b = e.target.closest(".profile-link");
    if (b) openProfile(b.dataset.slug);
  });
  $("profile-edit").addEventListener("click", () => openEditor(profileSlug));
  $("profile-delete").addEventListener("click", () => {
    const n = bySlug[profileSlug];
    if (!n) return;
    const c = direct(n.slug);
    if (c > 0) {
      $("confirm-text").textContent = n.name + " still has " + c +
        " direct reports. Move them first — removal is blocked while a person has reports.";
      $("confirm-yes").hidden = true;
      confirmAction = null;
    } else {
      $("confirm-text").textContent = "Remove " + n.name + " from the chart?";
      $("confirm-yes").hidden = false;
      const slug = n.slug;
      confirmAction = () => mutate(() => api("DELETE", "/api/people/" + encodeURIComponent(slug)));
    }
    $("confirm-modal").hidden = false;
  });
  $("confirm-yes").addEventListener("click", () => {
    const act = confirmAction;
    $("confirm-modal").hidden = true;
    confirmAction = null;
    if (act) act();
  });
  $("confirm-no").addEventListener("click", () => { $("confirm-modal").hidden = true; });

  // ---------- editor ----------
  function managerOptions(slug) {
    let list = people.filter(p => p.kind !== "function" && p.kind !== "planned");
    if (slug) {
      const ex = new Set([slug].concat(
        Array.from(T.descendantsOf(people, slug) || []).map(d => d.slug || d)));
      list = list.filter(p => !ex.has(p.slug));
    }
    if (slug === "abalengo-group") {
      list = list.filter(p => p.slug === "robin-seth" || p.slug === "amara-cole");
    }
    return list;
  }

  function openEditor(slug) {
    const n = slug ? bySlug[slug] : null;
    const adding = !n;
    const has4 = {};
    ["focus", "intro", "voice", "vision"].forEach(k => {
      has4[k] = adding || has(n, k);
      $("editor-" + k + "-row").hidden = !has4[k];
      $("editor-" + k).value = (!adding && has4[k] && n[k]) || "";
    });
    editorState = { slug: adding ? null : slug, adding, has: has4 };
    $("editor-slug").value = adding ? "" : slug;
    $("editor-name").value = adding ? "" : n.name || "";
    $("editor-role").value = adding ? "" : n.role || "";
    $("editor-status").value = adding ? "" : n.status || "";
    $("editor-kind-row").hidden = !adding;
    $("editor-kind").value = "person";
    const sel = $("editor-manager");
    sel.textContent = "";
    sel.disabled = false;
    if (!adding && !n.reportsTo) {
      sel.appendChild(new Option("None (top of chart)", ""));
      sel.disabled = true;
    } else {
      managerOptions(adding ? null : slug)
        .forEach(p => sel.appendChild(new Option(p.name + " — " + p.role, p.slug)));
      if (!adding) sel.value = n.reportsTo;
    }
    $("editor-error").hidden = true;
    $("editor-modal").hidden = false;
    $("editor-name").focus();
  }

  function editorError(msg) {
    const e = $("editor-error");
    e.textContent = msg;
    e.hidden = false;
  }

  function makeSlug(name) {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "person";
    let s = base;
    let i = 2;
    while (bySlug[s]) s = base + "-" + i++;
    return s;
  }

  $("editor-form").addEventListener("submit", async e => {
    e.preventDefault();
    if (!editorState) return;
    const name = $("editor-name").value.trim();
    const role = $("editor-role").value.trim();
    if (!name || !role) return editorError("Name and role are required.");
    const status = $("editor-status").value.trim();
    const manager = $("editor-manager").value;
    const st = editorState;
    const val = k => $("editor-" + k).value.trim();
    const extra = {};
    if (st.has.focus) extra.focus = val("focus");
    if (st.has.intro) extra.intro = val("intro");
    if (st.has.voice) extra.voice = val("voice") || null;
    if (st.has.vision) extra.vision = val("vision") || null;

    let job;
    if (st.adding) {
      if (!manager) return editorError("Choose a manager.");
      const node = Object.assign({
        slug: makeSlug(name), name, role, status: status || "Active",
        reportsTo: manager, kind: $("editor-kind").value,
        avatar: null, avatarPosition: null, sortOrder: 99, dottedReportsTo: null
      }, extra);
      job = () => api("POST", "/api/people", node);
    } else {
      const body = Object.assign({ name, role, status }, extra);
      const cur = bySlug[st.slug];
      if (!$("editor-manager").disabled && manager && manager !== cur.reportsTo) {
        const r = T.canReparent(people, st.slug, manager);
        if (r && !r.ok) return editorError(r.reason || "Cannot move there.");
        body.reportsTo = manager;
      }
      job = () => putPerson(st.slug, body);
    }
    if (await mutate(job)) {
      $("editor-modal").hidden = true;
      editorState = null;
    }
  });
  $("editor-cancel").addEventListener("click", e => {
    e.preventDefault();
    $("editor-modal").hidden = true;
  });
  $("add-btn").addEventListener("click", () => openEditor(null));

  // ---------- vision overlay ----------
  function openVision(n) {
    if (!n) return;
    let title = n.name;
    if (n.slug === "abalengo-group") title = "Abalengo Group";
    else if (String(n.role).startsWith("CEO, ")) title = n.role.slice(5);
    $("vision-title").textContent = title;
    $("vision-text").textContent = n.vision || "";
    $("vision-overlay").hidden = false;
  }
  const closeVision = () => { $("vision-overlay").hidden = true; };
  $("vision-close").addEventListener("click", closeVision);
  document.querySelector(".vision-backdrop").addEventListener("click", closeVision);

  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    closeVision();
    $("editor-modal").hidden = true;
    $("confirm-modal").hidden = true;
    results.hidden = true;
  });

  // ---------- search ----------
  function revealAndOpen(slug) {
    let cur = bySlug[slug];
    const guard = new Set();
    while (cur && cur.reportsTo && !guard.has(cur.slug)) {
      guard.add(cur.slug);
      collapsed.delete(cur.reportsTo);
      cur = bySlug[cur.reportsTo];
    }
    render();
    openProfile(slug);
  }

  searchBox.addEventListener("input", () => {
    const q = searchBox.value.trim().toLowerCase();
    results.textContent = "";
    if (!q) { results.hidden = true; return; }
    const m = people.filter(p =>
      String(p.name).toLowerCase().includes(q) ||
      String(p.role).toLowerCase().includes(q)).slice(0, 8);
    m.forEach(p => {
      const b = el("button", "search-result", p.name + " — " + p.role);
      b.type = "button";
      b.dataset.slug = p.slug;
      results.appendChild(b);
    });
    results.hidden = m.length === 0;
  });
  searchBox.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      const first = results.querySelector("button");
      if (first) { results.hidden = true; revealAndOpen(first.dataset.slug); }
    }
  });
  searchBox.addEventListener("blur", () => {
    setTimeout(() => { results.hidden = true; }, 200);
  });
  results.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    results.hidden = true;
    revealAndOpen(b.dataset.slug);
  });

  // ---------- misc ----------
  $("refresh-btn").addEventListener("click", async () => {
    await load();
    refreshView();
  });
  window.addEventListener("resize", scheduleRender);

  $("zoom-pct").textContent = "100%";
  load().then(render);
})();