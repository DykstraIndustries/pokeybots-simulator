# Pokeybots simulator — play and embed

These files are the ready-to-play Phase 1+ Capture The Balloon simulator.

## A. Open the standalone file locally

1. Download `pokeybots-simulator-standalone.html`.
2. Double-click it, or open it in Chrome, Edge, Firefox, or Safari.
3. No local server is required. The page is self-contained and works offline.
4. Open any file in the `lessons/` folder the same way. Those mini-labs are standalone HTML pages.

Keyboard, touch, and USB/Bluetooth gamepads work the same as the hosted build. If a browser blocks sound until the first click, press PLAY once.

## B. Host `pokeybots-simulator-web.zip` on Cloudflare Pages

1. Unzip `pokeybots-simulator-web.zip`. Confirm `index.html` is at the top of the unzipped folder, next to `assets/`, `favicon.svg`, and `lessons/`.
2. In Cloudflare: **Workers & Pages → Create → Pages → Upload assets**.
3. Upload the unzipped folder, not the zip itself.
4. Deploy. Cloudflare will give you a URL such as `https://pokeybots.pages.dev`.
5. The same unzipped folder also works on Netlify, GitHub Pages, or any static host. Asset paths are relative (`./`), so the game runs from a domain root or a subpath.

Local check after unzipping:

```bash
npx --yes serve .
```

## C. Embed on abcrobokits.com (Odoo Online)

Host the static build first (Cloudflare Pages or another HTTPS host). Then in Odoo Online:

1. Edit the page and add an **Embed** / HTML block.
2. Paste one of the snippets below.
3. Replace `https://YOUR_HOSTED_URL/` with the live simulator URL.

16:9 container:

```html
<div style="position:relative;width:100%;padding-top:56.25%;background:#1a1610;">
  <iframe
    src="https://YOUR_HOSTED_URL/"
    title="Pokeybots Capture The Balloon"
    style="position:absolute;inset:0;width:100%;height:100%;border:0;"
    allow="gamepad; fullscreen"
    allowfullscreen
    loading="lazy">
  </iframe>
</div>
```

2:1 container:

```html
<div style="position:relative;width:100%;padding-top:50%;background:#1a1610;">
  <iframe
    src="https://YOUR_HOSTED_URL/"
    title="Pokeybots Capture The Balloon"
    style="position:absolute;inset:0;width:100%;height:100%;border:0;"
    allow="gamepad; fullscreen"
    allowfullscreen
    loading="lazy">
  </iframe>
</div>
```

`allow="gamepad; fullscreen"` lets students use USB controllers and expand the match. The hosted page must be HTTPS for gamepads in most browsers.

## Rebuild

```bash
npm install
npm run package
```

That writes the zip, standalone HTML, and this README to `/cursor/stores/self/` when that folder exists. Pass another output directory as the first argument to `node scripts/package-deliverables.mjs`.
