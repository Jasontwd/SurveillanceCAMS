// Customer visit counts on the camera wall.
//
// Each shop's box runs visitor-counter (see ../visitor-counter). It counts
// people crossing the front-door line in UniFi Protect, leaves out entries
// matched to a recognised staff face, and serves daily totals as JSON. This
// script polls those boxes and shows today's numbers in a small strip at the
// bottom of the wall, with the last two weeks in a dialog.
(function () {
  "use strict";

  var POLL_MS = 2 * 60 * 1000;
  var DAYS = 14;

  var strip = document.getElementById("visitors-strip");
  var dialog = document.getElementById("visitors");
  var bodyEl = document.getElementById("visitors-body");
  var statusEl = document.getElementById("visitors-status");
  var counters = [];
  var timer = null;
  var latest = { shops: [], errors: [], updated: null };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function storeClass(name) {
    var s = (name || "").toLowerCase();
    return s === "auckland" || s === "christchurch" ? s : "other";
  }

  function fetchOne(base) {
    return fetch(base + "/api/counts?days=" + DAYS, { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      });
  }

  function poll() {
    if (!counters.length) return;
    Promise.all(counters.map(function (c) {
      return fetchOne(c).then(function (d) { return { ok: d }; },
        function (e) { return { err: c.replace(/^https:\/\//, "") + " (" + e.message + ")" }; });
    })).then(function (results) {
      var shops = [], errors = [];
      results.forEach(function (r) {
        if (r.ok && Array.isArray(r.ok.shops)) shops = shops.concat(r.ok.shops);
        else if (r.err) errors.push(r.err);
      });
      latest = { shops: shops, errors: errors, updated: new Date() };
      renderStrip();
      if (dialog.open) renderDialog();
    });
  }

  function today(shop) {
    var d = shop.days || [];
    return d.length ? d[d.length - 1] : { visitors: 0, entries: 0, staff: 0 };
  }

  function renderStrip() {
    strip.innerHTML = "";
    strip.appendChild(el("span", "visitors-label", "Visitors today"));
    latest.shops.forEach(function (shop) {
      var item = el("span", "visitors-item");
      item.appendChild(el("span", "store " + storeClass(shop.name), shop.name));
      item.appendChild(el("strong", null, String(today(shop).visitors)));
      strip.appendChild(item);
    });
    if (latest.errors.length) {
      strip.appendChild(el("span", "visitors-error",
        latest.shops.length ? "1+ counter offline" : "Counter offline"));
    }
    strip.hidden = false;
    renderBadges();
  }

  // Today's count on each shop's camera window: a badge in the bottom-right of
  // the first tile for that store (matched by store name, e.g. "Auckland").
  function renderBadges() {
    var old = document.querySelectorAll(".tile-visitors");
    for (var i = 0; i < old.length; i++) old[i].parentNode.removeChild(old[i]);
    latest.shops.forEach(function (shop) {
      var key = (shop.name || "").trim().toLowerCase();
      if (!key) return;
      var tile = document.querySelector('.tile[data-store="' + key.replace(/"/g, "") + '"]');
      if (!tile) return;
      var badge = el("button", "tile-visitors " + storeClass(shop.name));
      badge.type = "button";
      badge.title = shop.name + " visitors today (staff left out). Click for the last two weeks.";
      badge.appendChild(el("strong", null, String(today(shop).visitors)));
      badge.appendChild(el("span", null, "visitors today"));
      badge.onclick = openDialog;
      tile.appendChild(badge);
    });
  }

  function fmtDay(iso) {
    var p = iso.split("-");
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    return d.toLocaleDateString("en-NZ", { weekday: "short", day: "numeric" });
  }

  function sum(rows, key) {
    return rows.reduce(function (a, r) { return a + (r[key] || 0); }, 0);
  }

  function barChart(values, labels, cls, titles) {
    var max = Math.max.apply(null, values.concat([1]));
    var chart = el("div", "vbars " + cls);
    values.forEach(function (v, i) {
      var col = el("div", "vbar");
      col.title = titles ? titles[i] : labels[i] + ": " + v;
      var fill = el("div", "vbar-fill");
      fill.style.height = (v / max * 100) + "%";
      col.appendChild(el("span", "vbar-value", v ? String(v) : ""));
      col.appendChild(fill);
      col.appendChild(el("span", "vbar-label", labels[i]));
      chart.appendChild(col);
    });
    return chart;
  }

  function renderDialog() {
    bodyEl.innerHTML = "";
    latest.shops.forEach(function (shop) {
      var days = shop.days || [];
      var t = today(shop);
      var y = days.length > 1 ? days[days.length - 2] : null;
      var week = days.slice(-7);
      var section = el("section", "vshop " + storeClass(shop.name));
      var head = el("div", "vshop-head");
      head.appendChild(el("span", "store " + storeClass(shop.name), shop.name));
      head.appendChild(el("span", "vstat", "Today " + t.visitors));
      if (y) head.appendChild(el("span", "vstat", "Yesterday " + y.visitors));
      head.appendChild(el("span", "vstat", "Last 7 days " + sum(week, "visitors")));
      head.appendChild(el("span", "vstat muted", "Staff entries left out today: " + t.staff));
      section.appendChild(head);

      section.appendChild(el("h3", null, "Last " + days.length + " days"));
      section.appendChild(barChart(
        days.map(function (d) { return d.visitors; }),
        days.map(function (d) { return fmtDay(d.date); }),
        "days",
        days.map(function (d) {
          return fmtDay(d.date) + ": " + d.visitors + " visitors (" + d.entries +
            " door entries, " + d.staff + " staff)";
        })));

      if (Array.isArray(shop.today_by_hour)) {
        var hours = [], labels = [];
        for (var h = 7; h <= 19; h++) {
          hours.push(shop.today_by_hour[h] || 0);
          labels.push(h <= 12 ? h + (h === 12 ? "pm" : "am") : (h - 12) + "pm");
        }
        section.appendChild(el("h3", null, "Today by hour (7am to 7pm)"));
        section.appendChild(barChart(hours, labels, "hours"));
      }
      bodyEl.appendChild(section);
    });
    if (!latest.shops.length) {
      bodyEl.appendChild(el("p", "setup-note", "No counts yet."));
    }
    var bits = [];
    if (latest.updated) {
      bits.push("Updated " + latest.updated.toLocaleTimeString("en-NZ",
        { timeZone: "Pacific/Auckland", hour: "2-digit", minute: "2-digit" }) + ".");
    }
    if (latest.errors.length) bits.push("Can't reach: " + latest.errors.join(", ") + ".");
    statusEl.textContent = bits.join(" ");
  }

  function openDialog() {
    renderDialog();
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
  strip.onclick = openDialog;
  document.getElementById("visitors-close").onclick = function () {
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  };

  window.FormtechVisitors = {
    configure: function (list) {
      var next = (list || []).slice();
      if (next.join("|") === counters.join("|")) {
        // The wall redraws its tiles on save, so put the badges back.
        if (latest.shops.length) renderBadges();
        return;
      }
      counters = next;
      if (timer) clearInterval(timer);
      timer = null;
      latest = { shops: [], errors: [], updated: null };
      if (!counters.length) { strip.hidden = true; return; }
      poll();
      timer = setInterval(poll, POLL_MS);
    },
  };
})();
