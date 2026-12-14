(function () {
  "use strict";

  // Where the camera list comes from, in order of preference:
  //   1. This browser's saved setup (localStorage), entered with the Setup form.
  //   2. An optional local config.js (gitignored, for running from a folder).
  //   3. Nothing: the Setup form opens so the screen can be configured.
  // The share links are never stored in the repository or on the website.

  var STORAGE_KEY = "formtech-camera-wall:v1";

  var DEFAULT_CAMERAS = [
    { store: "Auckland", name: "Retail space", url: "" },
    { store: "Auckland", name: "Front desk & door", url: "" },
    { store: "Christchurch", name: "Camera 1", url: "" },
    { store: "Christchurch", name: "Camera 2", url: "" },
  ];

  // The UniFi share page shows the video inside a white card with a header and
  // details around it. To make the video fill a tile, the page is drawn at a
  // fixed size (UNIFI_PAGE) where the video sits at a known spot (UNIFI_VIDEO),
  // then scaled and shifted so only that spot is visible.
  var UNIFI_PAGE = { w: 1918, h: 855 };
  // Measured Dec 2026: the card is capped at 820px wide, so the video is
  // 748x421 at this spot whenever the page is at least this big.
  var UNIFI_VIDEO = { x: 585, y: 202, w: 748, h: 421 };

  var fileConfig = window.CAMERA_WALL_CONFIG || null;
  var imported = importFromLink();
  var settings = loadSettings();

  var grid = document.getElementById("grid");
  var clock = document.getElementById("clock");
  var dialog = document.getElementById("setup");
  var form = document.getElementById("setup-form");
  var rowsEl = document.getElementById("setup-rows");
  var errorEl = document.getElementById("setup-error");
  var tiles = [];
  var reloadTimer = null;

  // ---------- settings ----------

  function readSaved() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function loadSettings() {
    var saved = readSaved();
    var base = saved || fileConfig || {};
    var cams = Array.isArray(base.cameras) ? base.cameras.slice(0, 4) : [];
    for (var i = 0; i < 4; i++) {
      var d = DEFAULT_CAMERAS[i];
      var c = cams[i] || {};
      cams[i] = {
        store: c.store != null ? String(c.store) : d.store,
        name: c.name != null ? String(c.name) : d.name,
        url: c.url != null ? String(c.url).trim() : "",
      };
    }
    return {
      source: saved ? "browser" : fileConfig ? "file" : "none",
      title: base.title || "Formtech Cameras",
      autoReloadMinutes: base.autoReloadMinutes != null ? Number(base.autoReloadMinutes) : 60,
      zoomToVideo: base.zoomToVideo !== false,
      cameras: cams,
      counters: cleanCounters(base.counters),
    };
  }

  // With no address set, every screen uses Formtech's counter, so the
  // visitor strip shows without any setup. The private wall on formtech-hq
  // reads it from its own address; everywhere else uses the public one.
  var DEFAULT_COUNTER_HOST = "formtech-hq.taild18e67.ts.net";
  function countersOrDefault(list) {
    if (list.length) return list;
    if (location.hostname === DEFAULT_COUNTER_HOST) return [location.origin + "/visitors"];
    return ["https://" + DEFAULT_COUNTER_HOST + "/visitors"];
  }

  // Visitor counter addresses: one per shop box, e.g.
  // https://formtech-hq.taild18e67.ts.net/visitors
  function cleanCounters(list) {
    if (typeof list === "string") list = list.split(/[\s,]+/);
    if (!Array.isArray(list)) return [];
    return list.map(function (u) { return String(u).trim().replace(/\/+$/, ""); })
      .filter(function (u) { return isValidUrl(u); });
  }

  function saveSettings(s) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      title: s.title,
      autoReloadMinutes: s.autoReloadMinutes,
      zoomToVideo: s.zoomToVideo,
      cameras: s.cameras,
      counters: s.counters,
    }));
  }

  // ---------- setup links ----------
  // A setup link carries the settings after "#setup=" in the address. The part
  // after # is never sent to GitHub or any server; the page reads it, saves it
  // in this browser, then removes it from the address bar.

  function encodeSetup(s) {
    var json = JSON.stringify({
      autoReloadMinutes: s.autoReloadMinutes,
      zoomToVideo: s.zoomToVideo,
      cameras: s.cameras,
      counters: s.counters,
    });
    return btoa(unescape(encodeURIComponent(json)))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodeSetup(str) {
    var b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    return JSON.parse(decodeURIComponent(escape(atob(b64))));
  }

  function setupLink(s) {
    return location.origin + location.pathname + "#setup=" + encodeSetup(s);
  }

  function importFromLink() {
    var m = /^#setup=([A-Za-z0-9_-]+)$/.exec(location.hash);
    if (!m) return false;
    var ok = false;
    try {
      var data = decodeSetup(m[1]);
      if (data && Array.isArray(data.cameras)) {
        data.title = "Formtech Cameras";
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        ok = true;
      }
    } catch (e) { /* bad link: fall through */ }
    history.replaceState(null, "", location.pathname + location.search);
    return ok ? "ok" : "bad";
  }

  function clearSettings() {
    window.localStorage.removeItem(STORAGE_KEY);
  }

  function isValidUrl(url) {
    if (!url || url.indexOf("PASTE-") !== -1) return false;
    try {
      return new URL(url).protocol === "https:";
    } catch (e) {
      return false;
    }
  }

  // ---------- grid ----------

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function button(label, title, onClick) {
    var b = el("button", null, label);
    b.type = "button";
    b.title = title;
    b.onclick = onClick;
    return b;
  }

  function storeClass(store) {
    var s = (store || "").toLowerCase();
    if (s === "auckland") return "auckland";
    if (s === "christchurch") return "christchurch";
    return "other";
  }

  function makeFrame(url) {
    var f = document.createElement("iframe");
    f.src = url;
    f.allow = "autoplay; fullscreen; picture-in-picture";
    f.allowFullscreen = true;
    f.referrerPolicy = "no-referrer";
    if (settings.zoomToVideo) {
      f.className = "zoomed";
      f.style.width = UNIFI_PAGE.w + "px";
      f.style.height = UNIFI_PAGE.h + "px";
    }
    return f;
  }

  // Scale the fixed-size UniFi page so its video fits the tile, centred.
  function fitFrame(body) {
    var f = body.querySelector("iframe.zoomed");
    if (!f) return;
    var tw = body.clientWidth, th = body.clientHeight;
    if (!tw || !th) return;
    var v = UNIFI_VIDEO;
    var scale = Math.min(tw / v.w, th / v.h);
    var dx = (tw - v.w * scale) / 2 - v.x * scale;
    var dy = (th - v.h * scale) / 2 - v.y * scale;
    f.style.transform = "translate(" + dx + "px," + dy + "px) scale(" + scale + ")";
    // Hide the white card around the video (2px in, to skip its rounded corners).
    var c = 2;
    f.style.clipPath = "inset(" + (v.y + c) + "px " + (UNIFI_PAGE.w - v.x - v.w + c) + "px " +
      (UNIFI_PAGE.h - v.y - v.h + c) + "px " + (v.x + c) + "px)";
  }

  var resizeObserver = window.ResizeObserver
    ? new ResizeObserver(function (entries) { entries.forEach(function (e) { fitFrame(e.target); }); })
    : null;
  window.addEventListener("resize", function () {
    tiles.forEach(function (t) { fitFrame(t.body); });
  });

  function popOut(cam) {
    window.open(cam.url, "_blank", "noopener,width=960,height=560");
  }

  function render() {
    document.title = settings.title;
    document.getElementById("title").textContent = settings.title;
    grid.innerHTML = "";
    tiles = [];

    settings.cameras.forEach(function (cam, i) {
      var live = isValidUrl(cam.url);
      var tile = el("section", "tile");
      tile.setAttribute("aria-label", [cam.store, cam.name].filter(Boolean).join(" - "));
      if (cam.store) tile.setAttribute("data-store", cam.store.trim().toLowerCase());

      var head = el("div", "tile-head");
      if (cam.store) head.appendChild(el("span", "store " + storeClass(cam.store), cam.store));
      head.appendChild(el("span", "cam-name", cam.name || "Camera " + (i + 1)));

      var actions = el("div", "tile-actions");
      var body = el("div", "tile-body");

      if (live) {
        var expandBtn = button("Expand", "Fill the screen with this feed (Esc to return)", function () {
          toggleExpand(tile, expandBtn);
        });
        expandBtn.className = "expand";
        actions.appendChild(button("Reload", "Reload this feed", function () { reload(i); }));
        actions.appendChild(expandBtn);
        actions.appendChild(button("Pop out", "Open this feed in its own window", function () { popOut(cam); }));
        body.appendChild(makeFrame(cam.url));
        if (resizeObserver) resizeObserver.observe(body);
        if (settings.zoomToVideo) {
          // The UniFi controls are cropped away when zoomed, so a clear layer
          // on top lets the wall see mouse movement and double-clicks.
          var shield = el("div", "tile-shield");
          shield.title = "Double-click to expand";
          shield.ondblclick = function () { toggleExpand(tile, expandBtn); };
          tile.appendChild(shield);
        }
      } else {
        var ph = el("div", "placeholder");
        if (settings.source === "none") {
          ph.appendChild(el("strong", null, "No feed link on this screen yet"));
          ph.appendChild(el("span", null, "Click Setup to add the share links"));
        } else {
          ph.appendChild(el("strong", null, "Camera not yet installed"));
          ph.appendChild(el("span", null, "Add its share link with Setup"));
        }
        body.appendChild(ph);
      }

      tile.appendChild(head);
      tile.appendChild(actions);
      tile.appendChild(body);
      grid.appendChild(tile);
      tiles.push({ cam: cam, body: body, live: live });
    });
    tiles.forEach(function (t) { fitFrame(t.body); });

    if (reloadTimer) clearInterval(reloadTimer);
    reloadTimer = null;
    var mins = settings.autoReloadMinutes || 0;
    if (mins > 0) reloadTimer = setInterval(reloadAll, mins * 60 * 1000);

    if (window.FormtechVisitors) window.FormtechVisitors.configure(countersOrDefault(settings.counters));
  }

  function reload(i) {
    var t = tiles[i];
    if (!t || !t.live) return;
    t.body.innerHTML = "";
    t.body.appendChild(makeFrame(t.cam.url));
    fitFrame(t.body);
  }

  function reloadAll() {
    tiles.forEach(function (_, i) { reload(i); });
  }

  function toggleExpand(tile, btn) {
    var on = !tile.classList.contains("expanded");
    document.querySelectorAll(".tile.expanded").forEach(function (t) { t.classList.remove("expanded"); });
    document.querySelectorAll(".tile-actions .expand").forEach(function (b) { b.textContent = "Expand"; });
    if (on) {
      tile.classList.add("expanded");
      btn.textContent = "Restore";
    }
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
  }

  // ---------- setup form ----------

  function input(name, value, placeholder, type) {
    var i = document.createElement("input");
    i.name = name;
    i.type = type || "text";
    i.value = value;
    i.placeholder = placeholder || "";
    i.autocomplete = "off";
    i.spellcheck = false;
    return i;
  }

  function openSetup() {
    errorEl.textContent = "";
    rowsEl.innerHTML = "";
    document.getElementById("setup-link").hidden = true;
    document.getElementById("setup-copied").textContent = "";
    settings.cameras.forEach(function (cam, i) {
      var row = el("fieldset", "setup-row");
      row.appendChild(el("legend", null, "Tile " + (i + 1) + (i < 2 ? " (top)" : " (bottom)")));
      var store = el("label", null, "Store");
      store.appendChild(input("store" + i, cam.store, "Auckland"));
      var name = el("label", null, "Camera");
      name.appendChild(input("name" + i, cam.name, "Retail space"));
      var url = el("label", "wide", "Share link (leave blank if not installed yet)");
      url.appendChild(input("url" + i, cam.url, "https://monitor.ui.com/...", "url"));
      row.appendChild(store);
      row.appendChild(name);
      row.appendChild(url);
      rowsEl.appendChild(row);
    });
    form.elements.autoReload.value = settings.autoReloadMinutes;
    form.elements.zoomToVideo.checked = settings.zoomToVideo;
    form.elements.counters.value = settings.counters.join("\n");
    document.getElementById("setup-source").textContent =
      settings.source === "browser" ? "These links are saved in this browser only."
      : settings.source === "file" ? "Loaded from config.js. Saving here stores a copy in this browser."
      : "Nothing saved on this screen yet.";
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  function closeSetup() {
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var cams = [];
    for (var i = 0; i < 4; i++) {
      var url = form.elements["url" + i].value.trim();
      if (url && !isValidUrl(url)) {
        errorEl.textContent = "Tile " + (i + 1) + ": the share link must start with https://";
        form.elements["url" + i].focus();
        return;
      }
      cams.push({
        store: form.elements["store" + i].value.trim(),
        name: form.elements["name" + i].value.trim(),
        url: url,
      });
    }
    var mins = Math.max(0, Number(form.elements.autoReload.value) || 0);
    var counterText = form.elements.counters.value.trim();
    var counters = cleanCounters(counterText);
    if (counterText && counters.length !== counterText.split(/[\s,]+/).length) {
      errorEl.textContent = "Each visitor counter address must start with https://";
      form.elements.counters.focus();
      return;
    }
    try {
      saveSettings({
        title: settings.title,
        autoReloadMinutes: mins,
        zoomToVideo: form.elements.zoomToVideo.checked,
        cameras: cams,
        counters: counters,
      });
    } catch (err) {
      errorEl.textContent = "This browser would not save the settings (private mode?).";
      return;
    }
    settings = loadSettings();
    closeSetup();
    render();
  });

  document.getElementById("setup-cancel").onclick = closeSetup;
  document.getElementById("setup-copy").onclick = function () {
    var link = setupLink(settings);
    var out = document.getElementById("setup-link");
    out.value = link;
    out.hidden = false;
    out.select();
    var note = document.getElementById("setup-copied");
    function done(msg) { note.textContent = msg; }
    done("Send it privately: anyone with this link can watch the cameras.");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(
        function () { done("Copied. Send it privately: anyone with this link can watch the cameras."); },
        function () { done("Copy the link above. Send it privately: anyone with it can watch the cameras."); });
    }
  };
  document.getElementById("setup-clear").onclick = function () {
    if (!window.confirm("Remove the saved feed links from this browser?")) return;
    clearSettings();
    settings = loadSettings();
    closeSetup();
    render();
  };

  // ---------- top bar & keys ----------

  document.getElementById("open-setup").onclick = openSetup;
  document.getElementById("reload-all").onclick = reloadAll;
  document.getElementById("fullscreen").onclick = toggleFullscreen;
  document.getElementById("popout-all").onclick = function () {
    tiles.forEach(function (t) { if (t.live) popOut(t.cam); });
  };

  document.addEventListener("keydown", function (e) {
    if (dialog.open) return;
    if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
    if (e.key === "Escape") {
      var ex = document.querySelector(".tile.expanded .expand");
      if (ex) ex.click();
    } else if (e.key === "f" || e.key === "F") {
      toggleFullscreen();
    } else if (e.key === "r" || e.key === "R") {
      reloadAll();
    }
  });

  function tick() {
    clock.textContent = new Date().toLocaleString("en-NZ", {
      timeZone: "Pacific/Auckland",
      weekday: "short", day: "numeric", month: "short",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
  }

  // Show the controls while the mouse moves, hide them after 3 seconds.
  var uiTimer = null;
  function showUi() {
    document.body.classList.add("show-ui");
    if (uiTimer) clearTimeout(uiTimer);
    uiTimer = setTimeout(function () {
      if (!dialog.open) document.body.classList.remove("show-ui");
    }, 3000);
  }
  ["mousemove", "mousedown", "keydown", "touchstart"].forEach(function (ev) {
    document.addEventListener(ev, showUi, { passive: true });
  });

  function toast(msg) {
    var t = el("div", "toast", msg);
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 6000);
  }

  render();
  showUi();
  if (imported === "ok") toast("Camera setup saved on this screen.");
  if (imported === "bad") toast("That setup link didn't work. Ask for a new one, or use Setup.");
  tick();
  setInterval(tick, 1000);
  if (settings.source === "none") openSetup();
})();
