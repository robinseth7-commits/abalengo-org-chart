(function (root, factory) {
  // UMD-style wrapper: works as Node module and as browser global (window.OrgTree).
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.OrgTree = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var ROBIN = "robin-seth";
  var TUNU = "tunu-miah";
  var EVE = "eve-bond";
  var AMARA = "amara-cole";
  var ABALENGO_GROUP = "abalengo-group";

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  function isFunction(n) {
    return !!n && n.kind === "function";
  }

  function isApex(slug) {
    return slug === ROBIN || slug === TUNU;
  }

  // Deterministic comparator: sortOrder asc (missing last), then name, then slug.
  function compareNodes(a, b) {
    var sa = typeof a.sortOrder === "number" ? a.sortOrder : Infinity;
    var sb = typeof b.sortOrder === "number" ? b.sortOrder : Infinity;
    if (sa !== sb) return sa < sb ? -1 : 1;
    var na = String(a.name || "");
    var nb = String(b.name || "");
    if (na !== nb) return na < nb ? -1 : 1;
    var ga = String(a.slug || "");
    var gb = String(b.slug || "");
    if (ga !== gb) return ga < gb ? -1 : 1;
    return 0;
  }

  // Map parentSlug -> sorted array of non-function child nodes.
  function buildChildrenMap(nodes) {
    var map = new Map();
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (isFunction(n)) continue;
      if (n.reportsTo == null) continue;
      var list = map.get(n.reportsTo);
      if (!list) {
        list = [];
        map.set(n.reportsTo, list);
      }
      list.push(n);
    }
    map.forEach(function (list) {
      list.sort(compareNodes);
    });
    return map;
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /** Map slug -> node (first occurrence wins on duplicates). */
  function buildIndex(nodes) {
    var idx = new Map();
    for (var i = 0; i < nodes.length; i++) {
      if (!idx.has(nodes[i].slug)) idx.set(nodes[i].slug, nodes[i]);
    }
    return idx;
  }

  /** Direct reports sorted by sortOrder then name. Function nodes excluded. */
  function childrenOf(nodes, slug) {
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.reportsTo === slug && !isFunction(n)) out.push(n);
    }
    out.sort(compareNodes);
    return out;
  }

  /** Children as rendered in the tree (functions never rendered). */
  function treeChildrenOf(nodes, slug) {
    return childrenOf(nodes, slug);
  }

  /** Map parentSlug -> sorted array of ALL child nodes (functions included).
   *  Used for counting/traversal: per SPEC.md Appendix A, cumulative counts
   *  include every node in the line (Robin = Tunu = 44 = all 46 nodes minus
   *  the two Co-CEOs, Entropy the function included). Rendering uses
   *  buildChildrenMap, which excludes functions. */
  function buildFullChildrenMap(nodes) {
    var map = new Map();
    nodes.forEach(function (n) {
      if (!n.reportsTo) return;
      if (!map.has(n.reportsTo)) map.set(n.reportsTo, []);
      map.get(n.reportsTo).push(n);
    });
    map.forEach(function (list) { list.sort(compareNodes); });
    return map;
  }

  /** Set of all descendant slugs via reportsTo (all kinds, functions included). */
  function descendantsOf(nodes, slug) {
    var map = buildFullChildrenMap(nodes);
    var result = new Set();
    var stack = [slug];
    while (stack.length) {
      var cur = stack.pop();
      var kids = map.get(cur) || [];
      for (var i = 0; i < kids.length; i++) {
        var s = kids[i].slug;
        if (result.has(s) || s === slug) continue; // cycle guard
        result.add(s);
        stack.push(s);
      }
    }
    return result;
  }

  /**
   * Number of nodes beneath slug (excluding slug itself), counting ALL kinds
   * including the function node: SPEC.md Appendix A count check fixes
   * Robin = Tunu = 44 with the 46-node seed (46 minus the two Co-CEOs,
   * Entropy included). Fix applied by Eve during assembly, 15 Dec 2026:
   * Claude's first pass excluded functions and yielded 43; the spec's
   * stated value governs.
   * Special rule: robin-seth and tunu-miah both report the whole organisation.
   */
  function cumulativeCount(nodes, slug) {
    if (slug === ROBIN || slug === TUNU) {
      var count = 0;
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (n.slug === ROBIN || n.slug === TUNU) continue;
        count++;
      }
      return count;
    }
    return descendantsOf(nodes, slug).size;
  }

  /** Number of direct reports (functions excluded). tunu-miah has none in data. */
  function directCount(nodes, slug) {
    return childrenOf(nodes, slug).length;
  }

  /**
   * "apex" | "personal" | "business".
   * robin/tunu -> apex. Otherwise walk up reportsTo (starting at slug itself):
   * eve-bond -> personal, amara-cole -> business, root reached -> apex.
   */
  function branchOf(nodes, slug) {
    if (isApex(slug)) return "apex";
    var idx = buildIndex(nodes);
    var seen = new Set();
    var cur = slug;
    while (cur != null && !seen.has(cur)) {
      seen.add(cur);
      if (cur === EVE) return "personal";
      if (cur === AMARA) return "business";
      var node = idx.get(cur);
      if (!node) break;
      cur = node.reportsTo;
    }
    return "apex";
  }

  /** True if slug is a descendant of ancestorSlug. */
  function isDescendant(nodes, ancestorSlug, slug) {
    return descendantsOf(nodes, ancestorSlug).has(slug);
  }

  /** Slugs in the Abalengo line: amara-cole's subtree + robin, tunu, amara. */
  function abalengoMembers(nodes) {
    var set = descendantsOf(nodes, AMARA);
    set.add(ROBIN);
    set.add(TUNU);
    set.add(AMARA);
    return set;
  }

  /** Check whether `slug` may be moved under `newManagerSlug`. */
  function canReparent(nodes, slug, newManagerSlug) {
    var idx = buildIndex(nodes);
    var node = idx.get(slug);
    var mgr = idx.get(newManagerSlug);
    if (!node) return { ok: false, reason: "Node does not exist: " + slug };
    if (!mgr) return { ok: false, reason: "New manager does not exist: " + newManagerSlug };
    if (newManagerSlug === slug) return { ok: false, reason: "A node cannot report to itself" };
    if (isApex(slug)) return { ok: false, reason: "The co-CEOs cannot be moved" };
    if (mgr.kind === "planned") return { ok: false, reason: "Cannot report to a planned role" };
    if (mgr.kind === "function") return { ok: false, reason: "Cannot report to a function" };
    if (isDescendant(nodes, slug, newManagerSlug)) {
      return { ok: false, reason: "Cannot move a node under its own descendant (cycle)" };
    }
    if (slug === ABALENGO_GROUP && newManagerSlug !== ROBIN && newManagerSlug !== AMARA) {
      return { ok: false, reason: "Abalengo Group must report within the Abalengo line (Robin Seth or Amara Cole)" };
    }
    return { ok: true };
  }

  /** Returns an array of problem strings; empty means valid. */
  function validate(nodes) {
    var problems = [];
    var i;

    // Duplicate slugs
    var seenSlugs = new Set();
    var dupReported = new Set();
    for (i = 0; i < nodes.length; i++) {
      var s = nodes[i].slug;
      if (seenSlugs.has(s)) {
        if (!dupReported.has(s)) {
          problems.push("Duplicate slug: " + s);
          dupReported.add(s);
        }
      } else {
        seenSlugs.add(s);
      }
    }

    var idx = buildIndex(nodes);

    for (i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      // Missing parent / null parent
      if (n.reportsTo == null) {
        if (!isApex(n.slug)) problems.push("Node has no reportsTo: " + n.slug);
      } else {
        var parent = idx.get(n.reportsTo);
        if (!parent) {
          problems.push("Node " + n.slug + " reportsTo missing slug: " + n.reportsTo);
        } else if (isFunction(parent)) {
          problems.push("Function node " + parent.slug + " has child: " + n.slug);
        }
      }
    }

    // Cycles: walk up from every node; report each cycle once (keyed by its smallest slug).
    var cycleReported = new Set();
    for (i = 0; i < nodes.length; i++) {
      var path = [];
      var onPath = new Set();
      var cur = nodes[i].slug;
      while (cur != null && idx.has(cur)) {
        if (onPath.has(cur)) {
          var cycle = path.slice(path.indexOf(cur));
          var key = cycle.slice().sort()[0];
          if (!cycleReported.has(key)) {
            cycleReported.add(key);
            problems.push("Cycle detected: " + cycle.concat([cur]).join(" -> "));
          }
          break;
        }
        onPath.add(cur);
        path.push(cur);
        cur = idx.get(cur).reportsTo;
      }
    }

    return problems;
  }

  /**
   * Count of visible nodes in slug's subtree, including slug itself.
   * A collapsed node is visible but its descendants are not. Functions excluded.
   */
  function visibleSubtreeWeight(nodes, slug, collapsedSet) {
    var idx = buildIndex(nodes);
    var start = idx.get(slug);
    if (!start || isFunction(start)) return 0;
    var map = buildChildrenMap(nodes);
    var collapsed = collapsedSet || new Set();
    var seen = new Set();
    var count = 0;
    var stack = [slug];
    while (stack.length) {
      var cur = stack.pop();
      if (seen.has(cur)) continue;
      seen.add(cur);
      count++;
      if (collapsed.has(cur)) continue;
      var kids = map.get(cur) || [];
      for (var i = 0; i < kids.length; i++) stack.push(kids[i].slug);
    }
    return count;
  }

  return {
    buildIndex: buildIndex,
    childrenOf: childrenOf,
    treeChildrenOf: treeChildrenOf,
    descendantsOf: descendantsOf,
    cumulativeCount: cumulativeCount,
    directCount: directCount,
    branchOf: branchOf,
    isDescendant: isDescendant,
    canReparent: canReparent,
    abalengoMembers: abalengoMembers,
    validate: validate,
    visibleSubtreeWeight: visibleSubtreeWeight
  };
});