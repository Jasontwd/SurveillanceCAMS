# Camera wall

One screen, split into four, showing the live UniFi Protect feeds for both stores:

| | Left | Right |
|---|---|---|
| **Top** | Auckland: Retail space | Auckland: Front desk & door |
| **Bottom** | Christchurch: Camera 1 (not yet installed) | Christchurch: Camera 2 (not yet installed) |

It is a plain static web page with no build step and nothing to install.

## Open it

**Website:** https://jasontwd.github.io/SurveillanceCAMS/ (served by GitHub Pages from this repo).

The first time a screen opens the site, a **Setup** form asks for the share links. They are saved in that browser only (localStorage), so each PC or TV sets them up once. Use the **Setup** button to change them later, or *Clear saved links* to remove them from that browser.

To set up another computer in one click, open **Setup > Copy setup link** and send that link privately to whoever uses the other screen. Opening it saves the cameras in their browser. The settings ride after the `#` in the link, which browsers never send to the web server, and the page removes them from the address bar once saved. Anyone with a setup link can watch the cameras, so treat it like a password.

You can also open `index.html` straight from a folder. For a dedicated monitor, press **F** (or the *Full screen* button).

To run it as a kiosk on a shop PC that boots straight into the wall:

```
chrome --kiosk --autoplay-policy=no-user-gesture-required "https://jasontwd.github.io/SurveillanceCAMS/"
```

## Controls

- **Reload / Reload all** (or **R**): restart a feed that has frozen. Every feed also reloads automatically every 60 minutes (change it in Setup, or set it to `0`).
- **Expand**: fill the window with one feed. **Esc** returns to the grid.
- **Pop out / Pop out all**: open feeds in their own browser windows, as a fallback if a feed ever refuses to show inside the grid.

## Where the links are kept

The share links are **not** stored in this repository or on the website, because both are public and anyone with a link can watch that camera. Each browser keeps its own copy from the Setup form.

Optional: when running from a local folder, you can instead copy `config.example.js` to `config.js` (gitignored) and fill it in. A link saved with Setup takes priority over `config.js`.

## Adding the Christchurch cameras

1. In UniFi Protect, open the camera, choose **Share Livestream**, and copy the `https://monitor.ui.com/...` link.
2. On each screen, click **Setup**, paste it into the matching Christchurch tile (and rename `Camera 1` / `Camera 2` if you like), then **Save**.

A tile with no link shows the striped "Camera not yet installed" placeholder.

## Things to know about UniFi share links

- **One viewer at a time.** A share link only streams to one browser at once. If the link is open anywhere else (a phone, another PC, another tab), the tile shows *"Livestream Share Link is in Use"*. Close the other viewer, then press *Reload*.
- **Anyone with the link can watch.** Treat the links like passwords: never commit them, and revoke and re-share a link in Protect if it leaks.
- **Links expire if you set an expiry** when sharing. Create a new link and update `config.js` when that happens.

## Customer visit counts

Every screen shows a strip in the bottom-right corner with today's customer visits per shop, staff
excluded, from the [visitor counter](../visitor-counter/README.md) on formtech-hq. Nothing to set up:
leave **Setup > Visitor counter addresses** blank to use it, or enter other addresses to override it. Click it for the last
two weeks and today's visits by hour. The address is included in setup links.
