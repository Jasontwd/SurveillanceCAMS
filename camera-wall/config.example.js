// Camera wall configuration (example).
//
// Copy this file to config.js and paste in the real share links. config.js is
// gitignored so the links, which let anyone watch the feed, stay out of the repo.
//
// Each entry is one tile in the 2x2 grid, filled left-to-right, top-to-bottom.
// To add a camera, paste its UniFi Protect "Share Livestream" link into `url`.
// Leave `url` empty ("") to show a "not yet installed" placeholder.

window.CAMERA_WALL_CONFIG = {
  title: "Formtech Cameras",

  // Reload every feed on this interval (minutes) to recover from dropped
  // streams. Set to 0 to turn it off.
  autoReloadMinutes: 60,

  cameras: [
    {
      store: "Auckland",
      name: "Retail space",
      url: "https://monitor.ui.com/PASTE-AUCKLAND-RETAIL-LINK",
    },
    {
      store: "Auckland",
      name: "Front desk & door",
      url: "https://monitor.ui.com/PASTE-AUCKLAND-FRONT-DESK-LINK",
    },
    {
      store: "Christchurch",
      name: "Camera 1",
      url: "", // TODO: paste the Christchurch share link here once installed
    },
    {
      store: "Christchurch",
      name: "Camera 2",
      url: "", // TODO: paste the Christchurch share link here once installed
    },
  ],
};
