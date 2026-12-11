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

  var fileConfig = window.CAMERA_WALL_CONFIG || null;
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
      cameras: cams,
    };
  }

  function saveSettings(s) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      title: s.title,
      autoReloadMinutes: s.autoReloadMinutes,
      cameras: s.cameras,
    }));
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
    return f;
  }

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

      head.appendChild(actions);
      tile.appendChild(head);
      tile.appendChild(body);
      grid.appendChild(tile);
      tiles.push({ cam: cam, body: body, live: live });
    });

    if (reloadTimer) clearInterval(reloadTimer);
    reloadTimer = null;
    var mins = settings.autoReloadMinutes || 0;
    if (mins > 0) reloadTimer = setInterval(reloadAll, mins * 60 * 1000);
  }

  function reload(i) {
    var t = tiles[i];
    if (!t || !t.live) return;
    t.body.innerHTML = "";
    t.body.appendChild(makeFrame(t.cam.url));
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
    try {
      saveSettings({ title: settings.title, autoReloadMinutes: mins, cameras: cams });
    } catch (err) {
      errorEl.textContent = "This browser would not save the settings (private mode?).";
      return;
    }
    settings = loadSettings();
    closeSetup();
    render();
  });

  document.getElementById("setup-cancel").onclick = closeSetup;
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

  render();
  tick();
  setInterval(tick, 1000);
  if (settings.source === "none") openSetup();
})();
