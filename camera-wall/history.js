// Customer visits history for both shops.
//
// Reads /api/history from each visitor counter (see ../visitor-counter) and
// draws: visitors per day (click a day), that day hour by hour, the share of
// visitors by time of day, and a weekday x hour heatmap. The page holds no
// data of its own; everything is fetched live from the counter.
(function () {
  "use strict";

  var STORAGE_KEY = "formtech-camera-wall:v1";
  var DEFAULT_COUNTER_HOST = "formtech-hq.taild18e67.ts.net";
  var MAX_DAYS = 400;
  var WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // Time-of-day buckets: [label, first hour, last hour + 1]
  var PARTS = [["Morning", 0, 12], ["Lunch", 12, 14], ["Afternoon", 14, 17], ["Evening", 17, 24]];
  var COLORS = { akl: "#338ced", chc: "#e76624", other: "#9aa3b2" };
  // Ordinal shades for the time-of-day bars, morning (light) to evening (dark).
  var PART_SHADES = {
    akl: ["#cce3fd", "#84b9f3", "#338ced", "#1757ac"],
    chc: ["#fbd3bb", "#f39d6b", "#e76624", "#b0450f"],
    other: ["#e1e5eb", "#b9c0cb", "#8b93a1", "#5f6672"],
  };
  // Sequential blue for the heatmap, near zero recedes into the surface.
  var HEAT = ["#20252c", "#0e3d7e", "#1b64be", "#338ced", "#84b9f3", "#cce3fd"];

  var $ = function (id) { return document.getElementById(id); };
  var tip = $("tip");

  var state = {
    shops: [],        // [{id, name, key, days: [{date, visitors, entries, staff, hours|null}]}]
    filter: "all",    // "all" or a shop id
    from: null, to: null,
    selected: null,   // date string
    errors: [],
    limited: false,   // counter has no /api/history yet
  };

  // ---------- dates ----------

  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function iso(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function parse(s) { var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return iso(d); }
  function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / 864e5); }
  function nzToday() {
    // The counter's days are NZ days; use NZ time whatever the screen's zone.
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland" }).format(new Date());
    } catch (e) { return iso(new Date()); }
  }
  function weekdayIdx(s) { return (parse(s).getDay() + 6) % 7; }
  function shortDate(s) { var d = parse(s); return d.getDate() + " " + MONTHS[d.getMonth()]; }
  function longDate(s) {
    var d = parse(s);
    return WEEKDAYS[weekdayIdx(s)] + " " + d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
  }
  function hourLabel(h) {
    h = h % 24;
    if (h === 0) return "12 am";
    if (h === 12) return "12 pm";
    return h < 12 ? h + " am" : (h - 12) + " pm";
  }
  function hourRange(h) { return hourLabel(h) + " to " + hourLabel(h + 1); }
  function fmt(n) { return Math.round(n).toLocaleString("en-NZ"); }
  function fmt1(n) { return n >= 10 ? fmt(n) : (Math.round(n * 10) / 10).toLocaleString("en-NZ"); }

  // ---------- counters ----------

  function counterAddresses() {
    var list = [];
    try {
      var saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (saved && Array.isArray(saved.counters)) list = saved.counters;
    } catch (e) { /* ignore */ }
    list = list.map(function (u) { return String(u).trim().replace(/\/+$/, ""); })
      .filter(function (u) { return /^https?:\/\//.test(u); });
    if (list.length) return list;
    if (location.hostname === DEFAULT_COUNTER_HOST) return [location.origin + "/visitors"];
    return ["https://" + DEFAULT_COUNTER_HOST + "/visitors"];
  }

  function getJSON(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) {
      if (!r.ok) { var e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
      return r.json();
    });
  }

  function loadOne(base, from, to) {
    return getJSON(base + "/api/history?from=" + from + "&to=" + to).then(function (d) {
      return { shops: d.shops || [], limited: false };
    }, function (err) {
      if (err.status !== 404) throw err;
      // Older counter: daily totals only, hours for today only.
      var days = Math.min(MAX_DAYS, daysBetween(from, nzToday()) + 1);
      return getJSON(base + "/api/counts?days=" + days).then(function (d) {
        var today = nzToday();
        return {
          limited: true,
          shops: (d.shops || []).map(function (s) {
            return {
              id: s.id, name: s.name,
              days: (s.days || []).filter(function (r) { return r.date >= from && r.date <= to; })
                .map(function (r) {
                  return {
                    date: r.date, visitors: r.visitors, entries: r.entries, staff: r.staff,
                    hours: r.date === today && s.today_by_hour ? s.today_by_hour : null,
                  };
                }),
            };
          }),
        };
      });
    });
  }

  function shopKey(name) {
    var s = (name || "").toLowerCase();
    return s === "auckland" ? "akl" : s === "christchurch" ? "chc" : "other";
  }

  function load() {
    var from = state.from, to = state.to;
    $("status").textContent = "Loading…";
    var bases = counterAddresses();
    Promise.all(bases.map(function (b) {
      return loadOne(b, from, to).then(function (r) { return r; }, function (e) {
        return { error: b.replace(/^https?:\/\//, "") + " (" + e.message + ")" };
      });
    })).then(function (results) {
      if (from !== state.from || to !== state.to) return; // a newer load is running
      var shops = [], errors = [], limited = false;
      results.forEach(function (r) {
        if (r.error) { errors.push(r.error); return; }
        limited = limited || r.limited;
        r.shops.forEach(function (s) {
          s.key = shopKey(s.name);
          shops.push(s);
        });
      });
      state.shops = shops;
      state.errors = errors;
      state.limited = limited;
      if (state.filter !== "all" && !shops.some(function (s) { return s.id === state.filter; })) state.filter = "all";
      if (!state.selected || state.selected < from || state.selected > to) state.selected = to;
      var when = new Date().toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" });
      $("status").textContent = errors.length
        ? "Couldn't reach " + errors.join(", ") + ". Is this screen online?"
        : (limited ? "Hourly detail is only available for today until the counter is updated. " : "") + "Updated " + when;
      render();
    });
  }

  // ---------- derived data ----------

  function visibleShops() {
    return state.shops.filter(function (s) { return state.filter === "all" || s.id === state.filter; });
  }

  function dayList() {
    var out = [], d = state.from;
    while (d <= state.to) { out.push(d); d = addDays(d, 1); }
    return out;
  }

  function byDate(shop) {
    var m = {};
    shop.days.forEach(function (r) { m[r.date] = r; });
    return m;
  }

  function hoursFor(shop, date) {
    var r = byDate(shop)[date];
    return r && r.hours ? r.hours : null;
  }

  function hourWindow() {
    // Always show 7 am to 7 pm, widened if anyone came in earlier or later.
    var lo = 7, hi = 19;
    visibleShops().forEach(function (s) {
      s.days.forEach(function (r) {
        if (!r.hours) return;
        r.hours.forEach(function (v, h) { if (v > 0) { lo = Math.min(lo, h); hi = Math.max(hi, h + 1); } });
      });
    });
    return [lo, hi];
  }

  // ---------- svg helpers ----------

  var NS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  // Top of the y axis: four whole-number gridline steps of 1, 2 or 5 x 10^k.
  function niceMax(v) {
    var need = Math.max(1, v / 4);
    var p = Math.pow(10, Math.floor(Math.log10(need)));
    var steps = [1, 2, 5, 10];
    for (var i = 0; i < steps.length; i++) if (steps[i] * p >= need) return steps[i] * p * 4;
    return 40 * p;
  }
  function barPath(x, y, w, h, r) {
    if (h <= 0) return "";
    r = Math.min(r, w / 2, h);
    return "M" + x + "," + (y + h) + "V" + (y + r) + "Q" + x + "," + y + " " + (x + r) + "," + y +
      "H" + (x + w - r) + "Q" + (x + w) + "," + y + " " + (x + w) + "," + (y + r) + "V" + (y + h) + "Z";
  }

  function showTip(evt, title, rows) {
    tip.innerHTML = "";
    var t = document.createElement("div"); t.className = "t"; t.textContent = title; tip.appendChild(t);
    rows.forEach(function (r) {
      var row = document.createElement("div"); row.className = "r";
      var l = document.createElement("span");
      if (r.key) { var sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = COLORS[r.key]; l.appendChild(sw); }
      l.appendChild(document.createTextNode(r.label));
      var v = document.createElement("strong"); v.textContent = r.value;
      row.appendChild(l); row.appendChild(v); tip.appendChild(row);
    });
    tip.hidden = false;
    var x = evt.clientX + 14, y = evt.clientY + 14;
    var w = tip.offsetWidth, h = tip.offsetHeight;
    if (x + w > window.innerWidth - 8) x = evt.clientX - w - 14;
    if (y + h > window.innerHeight - 8) y = evt.clientY - h - 14;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  }
  function hideTip() { tip.hidden = true; }

  // Grouped bar chart: categories along x, one bar per series in each.
  // opts: {el, cats, labels(i), series:[{key, values}], height, onClick(i), tipTitle(i), selected}
  function groupedBars(opts) {
    var host = opts.el;
    host.innerHTML = "";
    var W = Math.max(320, host.clientWidth), H = opts.height || 240;
    var m = { l: 40, r: 8, t: 10, b: 26 };
    var pw = W - m.l - m.r, ph = H - m.t - m.b;
    var n = opts.cats.length, ns = opts.series.length;
    var max = 0;
    opts.series.forEach(function (s) { s.values.forEach(function (v) { if (v != null) max = Math.max(max, v); }); });
    var ymax = niceMax(max);
    var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": opts.aria || "" }, host);
    var grid = svgEl("g", { "class": "grid" }, svg), axis = svgEl("g", { "class": "axis" }, svg);
    for (var g = 0; g <= 4; g++) {
      var gy = m.t + ph - ph * g / 4;
      if (g > 0) svgEl("line", { x1: m.l, x2: W - m.r, y1: gy, y2: gy }, grid);
      svgEl("text", { x: m.l - 6, y: gy + 4, "text-anchor": "end" }, axis).textContent = fmt(ymax * g / 4);
    }
    var band = pw / n;
    var inner = Math.min(band * 0.8, 18 * ns + 2 * (ns - 1));
    var gap = ns > 1 && inner / ns > 4 ? 2 : 0;
    var bw = Math.max(1, (inner - gap * (ns - 1)) / ns);
    var every = Math.max(1, Math.ceil(n / Math.floor(pw / (opts.labelWidth || 46))));
    for (var i = 0; i < n; i++) {
      var x0 = m.l + band * i + (band - inner) / 2;
      opts.series.forEach(function (s, si) {
        var v = s.values[i];
        if (!v) return;
        var h = ph * v / ymax;
        svgEl("path", { d: barPath(x0 + si * (bw + gap), m.t + ph - h, bw, h, 4), fill: COLORS[s.key] }, svg);
      });
      if (i % every === 0) {
        svgEl("text", { x: m.l + band * i + band / 2, y: H - 8, "text-anchor": "middle" }, axis).textContent = opts.labels(i);
      }
    }
    svgEl("line", { x1: m.l, x2: W - m.r, y1: m.t + ph, y2: m.t + ph, "class": "baseline" }, svg);
    // Hit areas on top: the whole column, bigger than the bars.
    for (var j = 0; j < n; j++) {
      (function (i) {
        var hit = svgEl("rect", { x: m.l + band * i, y: m.t, width: band, height: ph, "class": "hit" + (opts.selected === i ? " sel" : "") }, svg);
        hit.addEventListener("mousemove", function (e) {
          showTip(e, opts.tipTitle(i), opts.series.map(function (s) {
            return { key: s.key, label: s.name, value: s.values[i] == null ? "n/a" : fmt(s.values[i]) };
          }));
        });
        hit.addEventListener("mouseleave", hideTip);
        if (opts.onClick) hit.addEventListener("click", function () { hideTip(); opts.onClick(i); });
      })(j);
    }
  }

  // ---------- render ----------

  function render() {
    renderFilters();
    renderLegend();
    renderKpis();
    renderDaily();
    renderDay();
    renderParts();
    renderHeat();
    renderTable();
    writeHash();
  }

  function renderFilters() {
    var box = $("shop-filter");
    box.innerHTML = "";
    var opts = [{ id: "all", name: "Both shops" }].concat(state.shops.map(function (s) { return { id: s.id, name: s.name, key: s.key }; }));
    if (state.shops.length < 2) opts = opts.slice(1);
    opts.forEach(function (o) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-pressed", String(state.filter === o.id || opts.length === 1));
      if (o.key) { var sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = COLORS[o.key]; b.appendChild(sw); }
      b.appendChild(document.createTextNode(o.name));
      b.addEventListener("click", function () { state.filter = o.id; render(); });
      box.appendChild(b);
    });
    var span = daysBetween(state.from, state.to) + 1;
    Array.prototype.forEach.call($("range-filter").querySelectorAll("button"), function (b) {
      b.setAttribute("aria-pressed", String(state.to === nzToday() && +b.dataset.days === span));
    });
    $("from").value = state.from; $("to").value = state.to;
    $("from").max = $("to").max = nzToday();
  }

  function renderLegend() {
    var html = visibleShops().length > 1 ? visibleShops().map(function (s) {
      return '<span><span class="swatch" style="background:' + COLORS[s.key] + '"></span>' + escapeHtml(s.name) + "</span>";
    }).join("") : "";
    $("legend-daily").innerHTML = html;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; });
  }

  function kpi(label, value, sub, rows) {
    var d = document.createElement("div");
    d.className = "kpi";
    d.innerHTML = '<div class="label"></div><div class="value"></div><div class="sub"></div>';
    d.children[0].textContent = label;
    d.children[1].textContent = value;
    d.children[2].textContent = sub || "";
    if (rows && rows.length) {
      var r = document.createElement("div"); r.className = "rows";
      rows.forEach(function (x) {
        var line = document.createElement("div");
        var l = document.createElement("span");
        var sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = COLORS[x.key];
        l.appendChild(sw); l.appendChild(document.createTextNode(x.label));
        var v = document.createElement("strong"); v.textContent = x.value;
        line.appendChild(l); line.appendChild(v); r.appendChild(line);
      });
      d.appendChild(r);
    }
    return d;
  }

  function renderKpis() {
    var box = $("kpis");
    box.innerHTML = "";
    var shops = visibleShops();
    if (!shops.length) { box.appendChild(kpi("Visitors", "–", state.errors.length ? "Counter offline" : "No data yet")); return; }
    var multi = shops.length > 1;

    var stats = shops.map(function (s) {
      var total = 0, open = 0, best = null, hourTot = new Array(24).fill(0), hourDays = 0;
      s.days.forEach(function (r) {
        total += r.visitors;
        if (r.visitors > 0) open++;
        if (!best || r.visitors > best.visitors) best = r;
        if (r.hours && r.visitors > 0) { hourDays++; r.hours.forEach(function (v, h) { hourTot[h] += v; }); }
      });
      var bh = -1, bv = 0;
      hourTot.forEach(function (v, h) { if (v > bv) { bv = v; bh = h; } });
      return { shop: s, total: total, open: open, best: best, bestHour: bh, bestHourAvg: hourDays ? bv / hourDays : 0 };
    });

    var total = stats.reduce(function (a, s) { return a + s.total; }, 0);
    box.appendChild(kpi("Total visitors", fmt(total), shortDate(state.from) + " to " + shortDate(state.to),
      multi ? stats.map(function (s) { return { key: s.shop.key, label: s.shop.name, value: fmt(s.total) }; }) : null));

    box.appendChild(kpi("Average per open day",
      multi ? "" : fmt1(stats[0].open ? stats[0].total / stats[0].open : 0),
      multi ? "Days with no visitors are left out" : stats[0].open + " days with visitors",
      multi ? stats.map(function (s) { return { key: s.shop.key, label: s.shop.name, value: fmt1(s.open ? s.total / s.open : 0) }; }) : null));

    box.appendChild(kpi("Busiest day",
      multi ? "" : (stats[0].best && stats[0].best.visitors ? fmt(stats[0].best.visitors) : "–"),
      multi ? "" : (stats[0].best && stats[0].best.visitors ? longDate(stats[0].best.date) : ""),
      multi ? stats.map(function (s) {
        return { key: s.shop.key, label: s.shop.name, value: s.best && s.best.visitors ? fmt(s.best.visitors) + " · " + shortDate(s.best.date) : "–" };
      }) : null));

    box.appendChild(kpi("Busiest hour",
      multi ? "" : (stats[0].bestHour >= 0 ? hourLabel(stats[0].bestHour) : "–"),
      multi ? "Average visitors in that hour" : (stats[0].bestHour >= 0 ? "About " + fmt1(stats[0].bestHourAvg) + " visitors on average" : "No hourly data yet"),
      multi ? stats.map(function (s) {
        return { key: s.shop.key, label: s.shop.name, value: s.bestHour >= 0 ? hourLabel(s.bestHour) + " · " + fmt1(s.bestHourAvg) : "–" };
      }) : null));
  }

  function renderDaily() {
    var shops = visibleShops(), days = dayList();
    var host = $("chart-daily");
    if (!shops.length) { host.innerHTML = '<div class="empty">No data</div>'; return; }
    var maps = shops.map(byDate);
    groupedBars({
      el: host, cats: days, height: 260, aria: "Visitors per day",
      labels: function (i) { return shortDate(days[i]); },
      series: shops.map(function (s, si) {
        return { key: s.key, name: s.name, values: days.map(function (d) { return maps[si][d] ? maps[si][d].visitors : 0; }) };
      }),
      tipTitle: function (i) { return longDate(days[i]); },
      selected: days.indexOf(state.selected),
      onClick: function (i) { state.selected = days[i]; render(); },
    });
  }

  function renderDay() {
    var d = state.selected, shops = visibleShops();
    $("day-title").textContent = d ? longDate(d) + ", hour by hour" : "Hour by hour";
    $("day-prev").disabled = !d || d <= state.from;
    $("day-next").disabled = !d || d >= state.to;
    var host = $("chart-day");
    if (!d || !shops.length) { host.innerHTML = '<div class="empty">Pick a day above</div>'; $("day-summary").textContent = ""; return; }
    var parts = shops.map(function (s) {
      var r = byDate(s)[d];
      return s.name + " " + (r ? fmt(r.visitors) : 0);
    });
    $("day-summary").textContent = "Visitors: " + parts.join(", ") + ".";
    var hasHours = shops.some(function (s) { return hoursFor(s, d); });
    if (!hasHours) {
      host.innerHTML = '<div class="empty">No hour-by-hour detail for this day' +
        (state.limited ? " until the counter is updated." : ".") + "</div>";
      return;
    }
    var w = hourWindow(), hours = [];
    for (var h = w[0]; h < w[1]; h++) hours.push(h);
    groupedBars({
      el: host, cats: hours, height: 240, labelWidth: 40, aria: "Visitors per hour",
      labels: function (i) { return hourLabel(hours[i]); },
      series: shops.map(function (s) {
        var hr = hoursFor(s, d);
        return { key: s.key, name: s.name, values: hours.map(function (x) { return hr ? hr[x] : null; }) };
      }),
      tipTitle: function (i) { return hourRange(hours[i]); },
    });
  }

  function renderParts() {
    var host = $("chart-parts");
    host.innerHTML = "";
    var shops = visibleShops();
    var box = document.createElement("div"); box.className = "parts"; host.appendChild(box);
    var any = false;
    shops.forEach(function (s) {
      var sums = [0, 0, 0, 0];
      s.days.forEach(function (r) {
        if (!r.hours) return;
        PARTS.forEach(function (p, pi) { for (var h = p[1]; h < p[2]; h++) sums[pi] += r.hours[h] || 0; });
      });
      var tot = sums.reduce(function (a, b) { return a + b; }, 0);
      if (!tot) return;
      any = true;
      var shades = PART_SHADES[s.key];
      var wrap = document.createElement("div"); wrap.className = "part-shop";
      var name = document.createElement("div"); name.className = "name";
      var sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = COLORS[s.key];
      name.appendChild(sw); name.appendChild(document.createTextNode(s.name + " · " + fmt(tot) + " visitors"));
      wrap.appendChild(name);
      var bar = document.createElement("div"); bar.className = "part-bar";
      var rows = document.createElement("div"); rows.className = "part-rows";
      PARTS.forEach(function (p, pi) {
        var pct = sums[pi] / tot * 100;
        if (sums[pi]) {
          var seg = document.createElement("div");
          seg.style.flex = String(sums[pi]); seg.style.background = shades[pi];
          seg.addEventListener("mousemove", function (e) {
            showTip(e, s.name + ", " + p[0].toLowerCase(), [
              { label: hourLabel(p[1]) + " to " + hourLabel(p[2]), value: "" },
              { label: "Visitors", value: fmt(sums[pi]) },
              { label: "Share", value: Math.round(pct) + "%" }]);
          });
          seg.addEventListener("mouseleave", hideTip);
          bar.appendChild(seg);
        }
        var cell = document.createElement("div");
        cell.innerHTML = '<div class="lbl"><span class="swatch"></span><span></span></div><div class="pct"></div><div class="n"></div>';
        cell.querySelector(".swatch").style.background = shades[pi];
        cell.querySelector(".lbl span:last-child").textContent = p[0];
        cell.querySelector(".pct").textContent = Math.round(pct) + "%";
        cell.querySelector(".n").textContent = fmt(sums[pi]) + " visitors";
        rows.appendChild(cell);
      });
      wrap.appendChild(bar); wrap.appendChild(rows); box.appendChild(wrap);
    });
    if (!any) host.innerHTML = '<div class="empty">No hourly data in these dates yet</div>';
  }

  function renderHeat() {
    var host = $("chart-heat");
    host.innerHTML = "";
    var shops = visibleShops();
    var w = hourWindow(), hours = [];
    for (var h = w[0]; h < w[1]; h++) hours.push(h);
    // Sum across visible shops per date, then average per weekday.
    var perDate = {};
    shops.forEach(function (s) {
      s.days.forEach(function (r) {
        if (!r.hours) return;
        var cur = perDate[r.date] || (perDate[r.date] = new Array(24).fill(0));
        r.hours.forEach(function (v, hh) { cur[hh] += v; });
      });
    });
    var sums = WEEKDAYS.map(function () { return new Array(24).fill(0); });
    var counts = [0, 0, 0, 0, 0, 0, 0];
    Object.keys(perDate).forEach(function (d) {
      var wd = weekdayIdx(d);
      counts[wd]++;
      perDate[d].forEach(function (v, hh) { sums[wd][hh] += v; });
    });
    if (!Object.keys(perDate).length) { host.innerHTML = '<div class="empty">No hourly data in these dates yet</div>'; $("legend-heat").innerHTML = ""; return; }
    var avg = sums.map(function (row, wd) { return row.map(function (v) { return counts[wd] ? v / counts[wd] : null; }); });
    var max = 0;
    avg.forEach(function (row) { hours.forEach(function (hh) { if (row[hh] != null) max = Math.max(max, row[hh]); }); });
    function step(v) {
      if (v == null || v <= 0 || !max) return 0;
      return Math.min(HEAT.length - 1, 1 + Math.floor((v / max) * (HEAT.length - 1) - 1e-9));
    }
    $("heat-hint").textContent = "Average visitors per hour on each weekday" +
      (shops.length > 1 ? ", both shops together" : ", " + shops[0].name) + ".";
    var W = Math.max(320, host.clientWidth), m = { l: 36, r: 4, t: 4, b: 22 };
    var cw = (W - m.l - m.r) / hours.length, ch = Math.min(30, Math.max(20, cw * 0.8));
    var H = m.t + ch * 7 + m.b;
    var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Average visitors by weekday and hour" }, host);
    var axis = svgEl("g", { "class": "axis" }, svg);
    var every = Math.max(1, Math.ceil(hours.length / Math.floor((W - m.l) / 40)));
    hours.forEach(function (hh, i) {
      if (i % every === 0) svgEl("text", { x: m.l + cw * i + cw / 2, y: H - 6, "text-anchor": "middle" }, axis).textContent = hourLabel(hh);
    });
    WEEKDAYS.forEach(function (wd, r) {
      svgEl("text", { x: m.l - 6, y: m.t + ch * r + ch / 2 + 4, "text-anchor": "end" }, axis).textContent = wd;
      hours.forEach(function (hh, i) {
        var v = avg[r][hh];
        var cell = svgEl("rect", {
          x: m.l + cw * i + 1, y: m.t + ch * r + 1, width: Math.max(1, cw - 2), height: ch - 2, rx: 3,
          fill: HEAT[step(v)],
        }, svg);
        cell.addEventListener("mousemove", function (e) {
          showTip(e, wd + ", " + hourRange(hh), [
            { label: "Average visitors", value: v == null ? "n/a" : fmt1(v) },
            { label: "Days counted", value: String(counts[r]) }]);
        });
        cell.addEventListener("mouseleave", hideTip);
      });
    });
    // Legend: the steps with their ranges.
    var parts = ['<span>Fewer</span>'];
    HEAT.forEach(function (c) { parts.push('<span class="swatch" style="margin:0;background:' + c + '"></span>'); });
    parts.push("<span>More (up to " + fmt1(max) + ")</span>");
    $("legend-heat").innerHTML = parts.join("");
  }

  function renderTable() {
    var shops = visibleShops(), days = dayList().slice().reverse();
    var maps = shops.map(byDate);
    var t = $("table");
    var head = "<thead><tr><th>Date</th>" + shops.map(function (s) {
      return '<th><span class="swatch" style="background:' + COLORS[s.key] + '"></span>' + escapeHtml(s.name) + "</th>";
    }).join("") + (shops.length > 1 ? "<th>Total</th>" : "") + "</tr></thead>";
    var body = days.map(function (d) {
      var vals = maps.map(function (m) { return m[d] ? m[d].visitors : 0; });
      var wd = weekdayIdx(d);
      return '<tr data-date="' + d + '"' + (d === state.selected ? ' class="sel"' : "") + '><td' + (wd >= 5 ? ' class="weekend"' : "") + ">" + longDate(d) + "</td>" +
        vals.map(function (v) { return "<td>" + fmt(v) + "</td>"; }).join("") +
        (shops.length > 1 ? "<td>" + fmt(vals.reduce(function (a, b) { return a + b; }, 0)) + "</td>" : "") + "</tr>";
    }).join("");
    t.innerHTML = head + "<tbody>" + body + "</tbody>";
  }

  function downloadCsv() {
    var shops = visibleShops(), days = dayList();
    var lines = [["date", "shop", "visitors", "door_entries", "staff_entries"].concat(
      Array.from({ length: 24 }, function (_, h) { return "h" + pad(h); })).join(",")];
    days.forEach(function (d) {
      shops.forEach(function (s) {
        var r = byDate(s)[d] || { visitors: 0, entries: 0, staff: 0, hours: null };
        lines.push([d, '"' + s.name.replace(/"/g, '""') + '"', r.visitors, r.entries, r.staff]
          .concat(r.hours ? r.hours : new Array(24).fill("")).join(","));
      });
    });
    var blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "formtech-visitors-" + state.from + "-to-" + state.to + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  // ---------- state in the address bar ----------

  function writeHash() {
    var h = "from=" + state.from + "&to=" + state.to + "&shop=" + state.filter + (state.selected ? "&day=" + state.selected : "");
    if (location.hash.slice(1) !== h) history.replaceState(null, "", "#" + h);
  }

  function readHash() {
    var q = {};
    location.hash.slice(1).split("&").forEach(function (p) { var kv = p.split("="); if (kv[0]) q[kv[0]] = decodeURIComponent(kv[1] || ""); });
    var re = /^\d{4}-\d{2}-\d{2}$/, today = nzToday();
    state.to = re.test(q.to || "") && q.to <= today ? q.to : today;
    state.from = re.test(q.from || "") && q.from <= state.to ? q.from : addDays(state.to, -29);
    if (daysBetween(state.from, state.to) >= MAX_DAYS) state.from = addDays(state.to, -(MAX_DAYS - 1));
    state.filter = q.shop || "all";
    state.selected = re.test(q.day || "") ? q.day : null;
  }

  function setRange(from, to) {
    if (from > to) { var x = from; from = to; to = x; }
    if (daysBetween(from, to) >= MAX_DAYS) from = addDays(to, -(MAX_DAYS - 1));
    state.from = from; state.to = to;
    if (!state.selected || state.selected < from || state.selected > to) state.selected = to;
    render();
    load();
  }

  // ---------- wire up ----------

  Array.prototype.forEach.call($("range-filter").querySelectorAll("button"), function (b) {
    b.addEventListener("click", function () { var to = nzToday(); setRange(addDays(to, -(+b.dataset.days - 1)), to); });
  });
  $("from").addEventListener("change", function () { if ($("from").value) setRange($("from").value, state.to); });
  $("to").addEventListener("change", function () { if ($("to").value) setRange(state.from, $("to").value > nzToday() ? nzToday() : $("to").value); });
  $("day-prev").addEventListener("click", function () { state.selected = addDays(state.selected, -1); render(); });
  $("day-next").addEventListener("click", function () { state.selected = addDays(state.selected, 1); render(); });
  $("table").addEventListener("click", function (e) {
    var tr = e.target.closest("tr[data-date]");
    if (!tr) return;
    state.selected = tr.dataset.date; render();
    $("chart-day").scrollIntoView({ behavior: "smooth", block: "center" });
  });
  $("csv").addEventListener("click", downloadCsv);
  var resizeTimer = null;
  window.addEventListener("resize", function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); });
  window.addEventListener("scroll", hideTip, { passive: true });

  readHash();
  render();
  load();
  setInterval(function () { if (state.to === nzToday() && !document.hidden) load(); }, 5 * 60 * 1000);
})();
