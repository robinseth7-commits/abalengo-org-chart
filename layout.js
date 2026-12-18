/* layout.js - pure org chart layout geometry (no DOM). Exposes window.OrgLayout and module.exports. */
(function (root) {
  "use strict";
  var CARD_W = 225, APEX_W = 245, GAP_X = 48, GAP_Y = 14, INDENT = 28, ROW_GAP = 18, BUS_GAP = 30;
  var APEX_GAP = 24, PAD_X = 24, PAD_Y = 20;
  var GROUP = "abalengo-group";
  var CEOS = ["marcus-hale", "claire-beaumont", "grace-adeyemi"];

  function R(n) { return Math.round(n); }

  // Build an SVG path string from a list of [x, y] points
  function pathOf(pts) {
    return pts.map(function (p, i) { return (i ? "L" : "M") + R(p[0]) + " " + R(p[1]); }).join(" ");
  }

  function compute(nodes, T, opts) {
    opts = opts || {};
    var collapsed = opts.collapsed || new Set();
    var heights = opts.heights || {};
    var ncols = Math.max(1, Math.floor(opts.columns || 1));
    var by = {};
    nodes.forEach(function (n) { by[n.slug] = n; });

    var par = new Map();      // slug -> parent slug (as laid out)
    var memo = {};
    var placements = new Map();

    function isApex(slug) { return !!by[slug] && !by[slug].reportsTo; }
    function widthOf(slug) { return isApex(slug) ? APEX_W : CARD_W; }
    function heightOf(slug) { return heights[slug] || 72; }

    // Visible, placeable children (functions never placed; collapsed nodes show none)
    function visKids(slug) {
      if (collapsed.has(slug)) return [];
      return (T.childrenOf(nodes, slug) || []).map(function (c) {
        return typeof c === "string" ? c : c.slug;
      }).filter(function (s) { return by[s] && by[s].kind !== "function"; });
    }

    function addShifted(items, b, dx, dy) {
      b.items.forEach(function (i) { items.push({ slug: i.slug, dx: i.dx + dx, dy: i.dy + dy }); });
    }

    // Recursive block: card plus indented stack of child blocks
    function blockOf(slug) {
      if (memo[slug]) return memo[slug];
      var cw = widthOf(slug), ch = heightOf(slug);
      var kids = visKids(slug);
      var items = [{ slug: slug, dx: 0, dy: 0 }];
      var res;
      if (slug === GROUP) {
        var ceos = CEOS.filter(function (s) { return kids.indexOf(s) >= 0; });
        var others = kids.filter(function (s) { return CEOS.indexOf(s) < 0; });
        var rowW = cw, rowH = ch;
        ceos.forEach(function (s, i) {
          par.set(s, slug);
          items.push({ slug: s, dx: CARD_W + ROW_GAP + i * (CARD_W + ROW_GAP), dy: 0 });
          rowW += ROW_GAP + CARD_W;
          rowH = Math.max(rowH, heightOf(s));
        });
        var y = ch + GAP_Y, maxW = 0, sumH = 0;
        others.forEach(function (s) {
          par.set(s, slug);
          var b = blockOf(s);
          addShifted(items, b, INDENT, y);
          y += b.h + GAP_Y;
          sumH += b.h;
          maxW = Math.max(maxW, b.w);
        });
        res = {
          w: Math.max(rowW, others.length ? INDENT + maxW : 0),
          h: rowH + (others.length ? GAP_Y + sumH + GAP_Y * (others.length - 1) : 0),
          items: items
        };
      } else {
        var yy = ch + GAP_Y, mw = 0, sh = 0;
        kids.forEach(function (s) {
          par.set(s, slug);
          var b = blockOf(s);
          addShifted(items, b, INDENT, yy);
          yy += b.h + GAP_Y;
          sh += b.h;
          mw = Math.max(mw, b.w);
        });
        res = {
          w: Math.max(cw, kids.length ? INDENT + mw : 0),
          h: ch + (kids.length ? GAP_Y + sh + GAP_Y * (kids.length - 1) : 0),
          items: items
        };
      }
      memo[slug] = res;
      return res;
    }

    // Senior head block: head card centred over a packed multi-column forest of its children
    function headBlock(slug) {
      var hw = widthOf(slug), hh = heightOf(slug);
      var kids = visKids(slug);
      var blocks = kids.map(function (s) { par.set(s, slug); return blockOf(s); });
      var n = Math.max(1, Math.min(ncols, blocks.length));
      var cols = [];
      for (var i = 0; i < n; i++) cols.push({ list: [], h: 0, w: 0 });
      blocks.forEach(function (b) {
        var c = cols[0];
        cols.forEach(function (k) { if (k.h < c.h) c = k; }); // shortest, ties -> leftmost
        var y = c.list.length ? c.h + GAP_Y : 0;
        c.list.push({ b: b, y: y });
        c.h = y + b.h;
        c.w = Math.max(c.w, b.w);
      });
      var forestW = 0, forestH = 0;
      cols.forEach(function (c, i) {
        c.x = forestW;
        forestW += c.w + (i < cols.length - 1 ? GAP_X : 0);
        forestH = Math.max(forestH, c.h);
      });
      var w = Math.max(forestW, hw);
      var headDx = R((w - hw) / 2), forestDx = R((w - forestW) / 2);
      var items = [{ slug: slug, dx: headDx, dy: 0 }];
      cols.forEach(function (c) {
        c.list.forEach(function (e) { addShifted(items, e.b, forestDx + c.x, hh + BUS_GAP + e.y); });
      });
      return { w: w, h: hh + (blocks.length ? BUS_GAP + forestH : 0), items: items };
    }

    function put(slug, x, y) {
      placements.set(slug, { x: R(x + PAD_X), y: R(y + PAD_Y), w: widthOf(slug), h: heightOf(slug) });
    }

    // ---- Top level: apex nodes ----
    var apexes = nodes.filter(function (n) { return !n.reportsTo && n.kind !== "function"; })
      .sort(function (a, b) {
        var d = (a.sortOrder || 0) - (b.sortOrder || 0);
        return d || String(a.name || a.slug).localeCompare(String(b.name || b.slug));
      }).map(function (n) { return n.slug; });
    if (!apexes.length) return { placements: placements, paths: [], width: 2 * PAD_X, height: 2 * PAD_Y };

    var sideBySide = apexes.length === 2 && !opts.stackApex;
    var apexW = 0, apexH = 0;
    apexes.forEach(function (s, i) {
      var h = heightOf(s);
      if (sideBySide) {
        put(s, i * (APEX_W + APEX_GAP), 0);
        apexW = (i + 1) * APEX_W + i * APEX_GAP;
        apexH = Math.max(apexH, h);
      } else {
        put(s, 0, apexH);
        apexW = APEX_W;
        apexH += h + (i < apexes.length - 1 ? 30 : 0);
      }
    });

    // ---- Senior heads: children of any visible apex, stacked vertically ----
    var heads = [];
    apexes.forEach(function (a) {
      visKids(a).forEach(function (s) { par.set(s, a); heads.push(s); });
    });
    var contentW = apexW, y0 = apexH + 46;
    heads.forEach(function (s, i) {
      var b = headBlock(s);
      b.items.forEach(function (it) { put(it.slug, it.dx, y0 + it.dy); });
      contentW = Math.max(contentW, b.w);
      y0 += b.h + ROW_GAP;
    });
    var contentH = heads.length ? y0 - ROW_GAP : apexH;

    // ---- Connector paths ----
    var joins = [], trunks = [], stds = [], dotted = [];
    var P = function (s) { return placements.get(s); };
    var apexBottom = Math.max.apply(null, apexes.map(function (s) { return P(s).y + P(s).h; }));

    for (var i = 1; i < apexes.length; i++) {
      var a1 = P(apexes[i - 1]), a2 = P(apexes[i]);
      var pts = sideBySide
        ? [[a1.x + a1.w, a1.y + a1.h / 2], [a2.x, a2.y + a2.h / 2]]
        : [[a1.x + a1.w / 2, a1.y + a1.h], [a2.x + a2.w / 2, a2.y]];
      joins.push({ from: apexes[i - 1], to: apexes[i], cls: "join", d: pathOf(pts) });
    }
    var first = P(apexes[0]);
    var S = sideBySide
      ? [(first.x + first.w + P(apexes[1]).x) / 2, first.y + first.h / 2]
      : [first.x + first.w / 2, first.y + first.h];
    var headSet = new Set(heads);
    var apexSet = new Set(apexes);

    placements.forEach(function (p, slug) {
      if (!par.has(slug)) return; // apex
      var parent = par.get(slug);
      if (apexSet.has(parent)) {
        var cx = p.x + p.w / 2;
        trunks.push({ from: "apex", to: slug, cls: "top-trunk",
          d: pathOf([S, [S[0], apexBottom + 20], [cx, apexBottom + 20], [cx, p.y]]) });
        return;
      }
      if (parent === GROUP && CEOS.indexOf(slug) >= 0) return; // covered by dotted path
      var pp = P(parent);
      var cy = p.y + p.h / 2;
      if (headSet.has(parent)) {
        // Bus-and-gutter routing for a senior head's forest units (fix by Eve,
        // 15 Dec 2026): the original centre-drop + mid-height horizontal run
        // crossed unrelated cards in neighbouring packed columns. Now: drop
        // from the head's bottom-centre to a bus line in the BUS_GAP above
        // the forest, run along the bus to a gutter 16px left of the child's
        // column, drop down the gutter, elbow into the child's left edge.
        // No segment ever crosses a card.
        var kidsOfHead = [];
        placements.forEach(function (q, s2) { if (par.get(s2) === parent) kidsOfHead.push(q); });
        var forestTop = Math.min.apply(null, kidsOfHead.map(function (q) { return q.y; }));
        var busY = R((pp.y + pp.h + forestTop) / 2);
        var gx = p.x - 16, hcx = pp.x + pp.w / 2;
        stds.push({ from: parent, to: slug, cls: "std",
          d: pathOf([[hcx, pp.y + pp.h], [hcx, busY], [gx, busY], [gx, cy], [p.x, cy]]) });
        return;
      }
      var sx = pp.x + 16;
      var sy = pp.y + pp.h;
      stds.push({ from: parent, to: slug, cls: "std", d: pathOf([[sx, sy], [sx, cy], [p.x, cy]]) });
    });

    // CEO row dotted line
    if (placements.has(GROUP)) {
      var g = P(GROUP), last = null;
      CEOS.forEach(function (s) {
        if (placements.has(s) && par.get(s) === GROUP && (!last || P(s).x > last.x)) last = P(s);
      });
      if (last) {
        var rowCy = g.y + g.h / 2;
        dotted.push({ from: GROUP, to: "ceo-row", cls: "dotted",
          d: pathOf([[g.x, rowCy], [last.x + last.w, rowCy]]) });
      }
    }

    return {
      placements: placements,
      paths: joins.concat(trunks, stds, dotted),
      width: R(contentW + 2 * PAD_X),
      height: R(contentH + 2 * PAD_Y)
    };
  }

  var api = { compute: compute, CARD_W: CARD_W, APEX_W: APEX_W, GAP_X: GAP_X, GAP_Y: GAP_Y,
    INDENT: INDENT, ROW_GAP: ROW_GAP, APEX_GAP: APEX_GAP, PAD_X: PAD_X, PAD_Y: PAD_Y,
    GROUP: GROUP, CEOS: CEOS };
  root.OrgLayout = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);