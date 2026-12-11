(function () {
  "use strict";

  var config = window.CAMERA_WALL_CONFIG;
  var missingConfig = !config;
  if (missingConfig) config = { cameras: [] };
  var cameras = (config.cameras || []).slice(0, 4);
  while (cameras.length < 4) cameras.push({ store: "", name: "Empty slot", url: "" });

  var grid = document.getElementById("grid");
  var tiles = [];

  if (config.title) {
    document.title = config.title;
    document.getElementById("title").textContent = config.title;
  }

  function storeClass(store) {
    var s = (store || "").toLowerCase();
    if (s === "auckland") return "auckland";
    if (s === "christchurch") return "christchurch";
    return "other";
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function isValidUrl(url) {
    if (!url || url.indexOf("PASTE-") !== -1) return false;
    try {
      var u = new URL(url);
      return u.protocol === "https:" || u.protocol === "http:";
    } catch (e) {
      return false;
    }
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

  cameras.forEach(function (cam, i) {
    var live = isValidUrl(cam.url);
    var tile = el("section", "tile");
    tile.setAttribute("aria-label", [cam.store, cam.name].filter(Boolean).join(" - "));

    var head = el("div", "tile-head");
    if (cam.store) head.appendChild(el("span", "store " + storeClass(cam.store), cam.store));
    head.appendChild(el("span", "cam-name", cam.name || "Camera " + (i + 1)));

    var actions = el("div", "tile-actions");
    var body = el("div", "tile-body");

    if (live) {
      var reloadBtn = el("button", null, "Reload");
      reloadBtn.type = "button";
      reloadBtn.title = "Reload this feed";
      reloadBtn.onclick = function () { reload(i); };

      var expandBtn = el("button", null, "Expand");
      expandBtn.type = "button";
      expandBtn.title = "Fill the screen with this feed (Esc to return)";
      expandBtn.onclick = function () { toggleExpand(tile, expandBtn); };

      var popBtn = el("button", null, "Pop out");
      popBtn.type = "button";
      popBtn.title = "Open this feed in its own window";
      popBtn.onclick = function () { popOut(cam); };

      actions.appendChild(reloadBtn);
      actions.appendChild(expandBtn);
      actions.appendChild(popBtn);
      body.appendChild(makeFrame(cam.url));
    } else {
      var ph = el("div", "placeholder");
      ph.appendChild(el("strong", null, missingConfig ? "No camera config" : "Camera not yet installed"));
      ph.appendChild(el("span", null, missingConfig
        ? "config.js not found: copy config.example.js to config.js and add the share links"
        : "Add its share link in camera-wall/config.js"));
      body.appendChild(ph);
    }

    head.appendChild(actions);
    tile.appendChild(head);
    tile.appendChild(body);
    grid.appendChild(tile);
    tiles.push({ cam: cam, body: body, live: live });
  });

  function reload(i) {
    var t = tiles[i];
    if (!t.live) return;
    t.body.innerHTML = "";
    t.body.appendChild(makeFrame(t.cam.url));
  }

  function reloadAll() {
    tiles.forEach(function (_, i) { reload(i); });
  }

  function toggleExpand(tile, btn) {
    var on = !tile.classList.contains("expanded");
    document.querySelectorAll(".tile.expanded").forEach(function (t) { t.classList.remove("expanded"); });
    document.querySelectorAll(".tile-actions button").forEach(function (b) {
      if (b.textContent === "Restore") b.textContent = "Expand";
    });
    if (on) {
      tile.classList.add("expanded");
      btn.textContent = "Restore";
    }
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
  }

  document.getElementById("reload-all").onclick = reloadAll;
  document.getElementById("fullscreen").onclick = toggleFullscreen;
  document.getElementById("popout-all").onclick = function () {
    tiles.forEach(function (t) { if (t.live) popOut(t.cam); });
  };

  document.addEventListener("keydown", function (e) {
    if (e.target && /input|textarea/i.test(e.target.tagName)) return;
    if (e.key === "Escape") {
      var ex = document.querySelector(".tile.expanded");
      if (ex) ex.querySelector(".tile-actions button:nth-child(2)").click();
    } else if (e.key === "f" || e.key === "F") {
      toggleFullscreen();
    } else if (e.key === "r" || e.key === "R") {
      reloadAll();
    }
  });

  var mins = Number(config.autoReloadMinutes) || 0;
  if (mins > 0) setInterval(reloadAll, mins * 60 * 1000);

  var clock = document.getElementById("clock");
  function tick() {
    clock.textContent = new Date().toLocaleString("en-NZ", {
      timeZone: "Pacific/Auckland",
      weekday: "short", day: "numeric", month: "short",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
  }
  tick();
  setInterval(tick, 1000);
})();
