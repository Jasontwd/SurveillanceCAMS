# Camera wall

One screen, split into four, showing the live UniFi Protect feeds for both stores:

| | Left | Right |
|---|---|---|
| **Top** | Auckland: Retail space | Auckland: Front desk & door |
| **Bottom** | Christchurch: Camera 1 (not yet installed) | Christchurch: Camera 2 (not yet installed) |

It is a plain static web page with no build step and nothing to install.

## Open it

Double-click `index.html`, or open it in Chrome / Edge. For a dedicated monitor, press **F** (or the *Full screen* button).

To run it as a kiosk on a shop PC that boots straight into the wall:

```
chrome --kiosk --autoplay-policy=no-user-gesture-required "file:///C:/path/to/camera-wall/index.html"
```

## Controls

- **Reload / Reload all** (or **R**): restart a feed that has frozen. Every feed also reloads automatically every 60 minutes (change `autoReloadMinutes` in `config.js`, or set it to `0`).
- **Expand**: fill the window with one feed. **Esc** returns to the grid.
- **Pop out / Pop out all**: open feeds in their own browser windows, as a fallback if a feed ever refuses to show inside the grid.

## Setting up `config.js`

The share links are **not** stored in this repository, because it is public and anyone with a link can watch that camera. Copy `config.example.js` to `config.js` (it is gitignored) and paste the real links in. Without `config.js` every tile says "No camera config".

## Adding the Christchurch cameras

1. In UniFi Protect, open the camera, choose **Share Livestream**, and copy the `https://monitor.ui.com/...` link.
2. Paste it into the matching entry's `url` in `config.js` (and rename `Camera 1` / `Camera 2` if you like).
3. Reload the page.

An entry with an empty `url` shows the striped "Camera not yet installed" placeholder.

## Things to know about UniFi share links

- **One viewer at a time.** A share link only streams to one browser at once. If the link is open anywhere else (a phone, another PC, another tab), the tile shows *"Livestream Share Link is in Use"*. Close the other viewer, then press *Reload*.
- **Anyone with the link can watch.** Treat the links in `config.js` like passwords: never commit them, and revoke and re-share a link in Protect if it leaks.
- **Links expire if you set an expiry** when sharing. Create a new link and update `config.js` when that happens.
