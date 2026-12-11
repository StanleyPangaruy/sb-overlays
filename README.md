# LGU Overlays: Lower Third for OBS

A live lower third (logo, red title bar, social strip, clock and scrolling ticker) that runs as an OBS **Browser Source**. You control it from a web panel.

## Run

**Windows:** double-click **`start.bat`**. On the first run it installs dependencies, then starts the server and opens the control panel. Keep the window open while streaming; close it to stop.

Or from a terminal:

```bash
npm install
npm start
```

| Page | URL |
|---|---|
| Overlay (for OBS) | `http://localhost:3000/overlay` |
| Overlay, SB session version | `http://localhost:3000/overlay?theme=sb` |
| Control panel | `http://localhost:3000/control` (or `http://<this-PC-IP>:3000/control` from another device on the LAN) |

## OBS setup

1. Sources → **+** → **Browser**.
2. URL: `http://localhost:3000/overlay`. Width **1920**, Height **1080**.
3. Untick "Shutdown source when not visible" so the ticker keeps its position.
4. Leave Custom CSS empty (the page is already transparent).

## Two versions: livestreams and SB sessions

The lower third has two versions, picked by the browser source's URL. Each has **its own settings** (title, ticker, colours, clock, social strip, show/hide):

| Version | Look | URL ends with | Settings file (local) | Settings file (online) |
|---|---|---|---|---|
| Usual livestreams | red title bar, blue ticker | `/overlay` (or `/` online) | `data/state.json` | `static/config.json` |
| Sangguniang Bayan sessions | blue title bar, red ticker | `/overlay?theme=sb` (or `/?theme=sb` online) | `data/state-sb.json` | `static/config-sb.json` |

Make one browser source per version (for example in an "SB Session" scene).

**Control panel:** the **Usual | SB** switch at the top picks which version you're editing; Apply acts on that version. The lower third is always on in the overlay: show or hide it from your stream switcher (OBS, YoloBox). Open `/control?style=sb` to start on SB, handy as a second OBS dock.

**Shared by both:** the logo and the corner badge.

**Online:** `config-sb.json` only needs what differs from `config.json`; anything it leaves out (for example the ticker) comes from `config.json`. Add `"tickerItems": [...]` to it to give SB its own ticker.

## Separate links for each part

Add `?only=` to the URL to show just one part, so each part can be its own OBS browser source (show, hide or move them separately). All are 1920 x 1080.

| Part | Online (Vercel) | Local |
|---|---|---|
| Everything (as before) | `/` | `/overlay` |
| Lower third only (title bar, ticker, clock, socials, seal) | `/?only=lowerthird` | `/overlay?only=lowerthird` |
| Top-right logo badge only | `/?only=corner` | `/overlay?only=corner` |

Combine with the SB version using `&`, e.g. `/?only=lowerthird&theme=sb`. Use either the separate links or the everything link in a scene, not both, or the part shows twice.

## Corner logo badge (top right)

A small white badge in the top-right corner shows the **LIVE Lopez** logo and the **PICTU** logo in turn: every 8 seconds it spins (turns around its vertical axis) to the other one. It is on in both versions (usual and SB session).

Settings, in `static/config.json` (online) or the `server.js` defaults (local):

```json
"cornerLogos": {
  "visible": true,
  "images": ["assets/corner-live-lopez.png", "assets/corner-pictu.png"],
  "seconds": 8
}
```

- `visible: false` hides it; `seconds` is the time between spins (3 or more).
- Add or reorder logos in `images`. Use small square PNGs (about 320 x 320 px, transparent or white background); the badge is 132 px on screen. The 6000 px originals (`live_lopez.png`, `pictu_small.png`) are too heavy for OBS and are kept out of Git.


- The title plate has two tiers: **label | title** in capitals on the coloured bar, and a white bar under it. While the ticker is on, it scrolls on the white bar (the Usual setup); with the ticker off, the white bar shows the optional **second line** (the SB setup), and an empty second line hides it.
- Text edits (title, second line, ticker, social) are staged. Press **Apply changes** (or Ctrl+Enter) to put them on air.
- Checkboxes, colours and ticker speed apply instantly.
- Upload the municipal seal under **More settings → Logo**. A transparent PNG works best.
- Settings are saved in `data/state.json` and survive restarts.

## Facebook posts → ticker

The panel can pull recent posts from the municipality's Facebook Page through the official Graph API. You tick the posts you want, they're trimmed into ticker lines, and you review them and press Apply. Nothing goes on air automatically.

Requirements (Meta only allows this for Pages you manage):

1. Someone with a role on the Page creates an app at <https://developers.facebook.com> (type: Business).
2. Use **Graph API Explorer** to get a *User* token with `pages_show_list` and `pages_read_engagement`. Call `GET /me/accounts` to get the Page's `id` and `access_token`.
3. Exchange it for a **long-lived** Page token: first get a long-lived user token via `GET /oauth/access_token?grant_type=fb_exchange_token&client_id=APP_ID&client_secret=APP_SECRET&fb_exchange_token=USER_TOKEN`, then call `/me/accounts` again with it. The Page token you get then doesn't expire.
4. Copy `.env.example` to `.env`, fill in `FB_PAGE_ID` and `FB_PAGE_TOKEN`, then restart.

Keep `.env` private. It's git-ignored.

## AI rewrite (Claude Haiku)

The Facebook card in the panel has a **Rewrite with AI** button. It takes the posts you ticked, plus any you paste into the box (one post per line), and asks Claude Haiku to write ticker lines in the house style: "HEADLINE: one sentence", names and numbers exact, birthdays combined, no "TINGNAN", past dates reworded. It merges them with the current ticker and suggests which old lines to drop.

You check the result: untick, edit or reorder lines, press **Use these lines**, then **Apply**. Nothing goes on air until you apply.

Setup: create an API key at <https://console.anthropic.com> (API keys), and set `ANTHROPIC_API_KEY` in `.env` (on the VPS: `/etc/lgu-overlays/env`), then restart. A run of about 10 posts costs a fraction of a US cent. Set a monthly spend limit in the Console to be safe. Without a key the button is hidden.

## Hosting on the VPS (overlay.livelopez.gov.ph)

The full server (control panel, live updates, Facebook, AI) runs on the GoDaddy VPS that hosts livelopez.gov.ph (AlmaLinux 9, WHM/cPanel), behind Cloudflare. It is set up the same way as monitor.livelopez.gov.ph:

```text
OBS / panel ──HTTPS──► Cloudflare ──HTTPS──► Apache (cPanel) ──► overlays on 127.0.0.1:8780
                                               │
                                               └─ livelopez.gov.ph and other sites: unchanged
```

- The overlays run as their own service (`lgu-overlays`) under their own system user, reachable only from the server itself. Apache forwards **only** `overlay.livelopez.gov.ph` to it, including the live connection (`/ws`).
- Code in `/opt/lgu-overlays`, saved title/ticker/logo in `/var/lib/lgu-overlays`, settings (password, keys) in `/etc/lgu-overlays/env`.

`SERVER_IP` below is the VPS's public IP address (GoDaddy → the server, or the top of WHM). It is deliberately not written here, because this repository is public.

You need WHM root access (WHM → **Terminal**), the cPanel account name (WHM → **List Accounts**; it is `ictulopez` for livelopez.gov.ph) and the Cloudflare dashboard.

### 1. Create the subdomain (cPanel)

WHM → **List Accounts** → the livelopez.gov.ph account → **cPanel** → **Domains** → **Create A New Domain** → `overlay.livelopez.gov.ph`. Untick "Share document root" if offered.

### 2. Make the HTTPS certificate (Cloudflare)

Cloudflare → livelopez.gov.ph → **SSL/TLS** → **Origin Server** → **Create Certificate**: let Cloudflare generate the key (RSA), hostname `overlay.livelopez.gov.ph` only, 15 years → **Create**. Keep the page open: the **private key is shown only once**.

### 3. Install the certificate (cPanel)

Same cPanel account → **Security** → **SSL/TLS** → **Manage SSL sites**: domain `overlay.livelopez.gov.ph`, paste the **Origin Certificate** into CRT and the **Private Key** into KEY → **Install Certificate**. (cPanel warns browsers don't trust it: expected, only Cloudflare connects with it.)

### 4. Install the overlays (WHM Terminal, as root)

```bash
git clone https://github.com/StanleyPangaruy/sb-overlays.git /opt/lgu-overlays
sudo bash /opt/lgu-overlays/deploy/setup-cpanel.sh ictulopez
```

The script:

1. checks the server: cPanel account, subdomain, certificate, Apache modules and Apache's current settings;
2. uses Node.js 20.12+ if the server has it, otherwise installs cPanel's own Node.js 22 package (`ea-nodejs22`, in `/opt/cpanel`), leaving any Node.js already on the server untouched;
3. installs the overlays in `/opt/lgu-overlays`;
4. asks for the **control panel password**, and optionally the Anthropic API key (nothing typed is shown; Enter skips the key);
5. starts the `lgu-overlays` service on `127.0.0.1:8780` (the next free port if that one is taken);
6. adds the Apache forwarding for this subdomain only, checks Apache's settings, and **removes it again without restarting Apache if Apache rejects it**;
7. checks the overlay page, the control panel and the live connection on the server itself.

It ends with `Done. https://overlay.livelopez.gov.ph works on this server.` If not, send the last lines to whoever is helping you.

> If step 1 says a module is off: WHM → **EasyApache 4** → **Customize** → **Apache Modules** → turn on `mod_proxy`, `mod_proxy_http`, `mod_proxy_wstunnel`, `mod_headers`, `mod_rewrite` → **Provision**, then run the script again. It is safe to run again at any time.

On first start the server copies the title, ticker and colours from `static/config.json` and `config-sb.json`, so it begins with what the Vercel version shows.

### 5. Cloudflare settings

Cloudflare → livelopez.gov.ph:

1. **DNS** → **Records** → **Add record**: Type `A`, Name `overlay`, IPv4 `SERVER_IP`, Proxy status **Proxied** (orange cloud) → **Save**.
2. **SSL/TLS** → **Overview**: if the mode is already **Full (strict)**, skip this. Otherwise **don't change it** (the main site depends on it). Instead: **Rules** → **Configuration Rules** → **Create rule** → name `Overlay SSL` → *Hostname* *equals* `overlay.livelopez.gov.ph` → **SSL** → **Full (strict)** → **Deploy**.
3. **Caching** → **Cache Rules** → **Create rule** → name `Overlay no cache` → *Hostname* *equals* `overlay.livelopez.gov.ph` → **Bypass cache** → **Deploy**. (Without it Cloudflare keeps old copies of `overlay.js`, `overlay.css` and the logo after an update.)

Then open `https://overlay.livelopez.gov.ph/control` and log in, and open `https://overlay.livelopez.gov.ph/overlay?preview` in another tab: a title change applied in the panel should show within a second.

### Links for OBS

The panel's **Links for OBS** box lists them, with Copy buttons:

| What | URL |
|---|---|
| Control panel (password) | `https://overlay.livelopez.gov.ph/control` |
| Lower third only | `https://overlay.livelopez.gov.ph/overlay?only=lowerthird` |
| SB lower third only | `https://overlay.livelopez.gov.ph/overlay?only=lowerthird&theme=sb` |
| Corner badge | `https://overlay.livelopez.gov.ph/overlay?only=corner` |

The overlay links stay public so OBS can load them; only the panel and its API need the password. Overlays connected without a login can only receive updates, never send them.

### Day to day

| Task | Command (WHM Terminal) |
| --- | --- |
| Install the newest code from GitHub | `sudo bash /opt/lgu-overlays/deploy/update.sh` |
| Change the password or keys | `nano /etc/lgu-overlays/env`, then `systemctl restart lgu-overlays` |
| See what happened | `journalctl -u lgu-overlays -n 100` |

Title and ticker changes never need any of this: do them in the panel. `update.sh` copies the saved settings to `/var/lib/lgu-overlays/backups` before each update (newest 12 kept).

### Troubleshooting

| What you see | Likely cause and fix |
| --- | --- |
| Cloudflare **526** "Invalid SSL certificate" | The origin certificate isn't installed for the subdomain (step 3), or SSL is Full (strict) without it. |
| Cloudflare **521/522** | Apache isn't answering: WHM → **Restart Services** → HTTP Server (Apache). |
| **502** "Bad gateway" | The overlay service is down: `systemctl status lgu-overlays` and `journalctl -u lgu-overlays -n 50`. |
| The overlay shows but never updates | The live connection (`/ws`) is blocked: this server has cPanel's NGINX in front of Apache, so the setup script adds `/etc/nginx/conf.d/users/ictulopez/overlay.livelopez.gov.ph/lgu-overlays-ws.conf` to pass `/ws` straight to the overlays. Check that file exists and that the script's last check said `101`. |
| **403** page from Apache (not the panel's own pages) | Usually ModSecurity. WHM → **ModSecurity Tools** → **Hits List** shows the rule. To turn it off for this subdomain only, add `<IfModule security2_module>SecRuleEngine Off</IfModule>` to `/etc/apache2/conf.d/userdata/ssl/2_4/ictulopez/overlay.livelopez.gov.ph/lgu-overlays.conf`, then run `/usr/local/cpanel/scripts/rebuildhttpdconf && /usr/local/cpanel/scripts/restartsrv_httpd`. |
| OBS shows a Cloudflare challenge page | A Security setting (Bot Fight Mode, "Under Attack" mode or a WAF rule) is challenging the overlay. Add a WAF **Skip** rule for *Hostname equals* `overlay.livelopez.gov.ph`, or turn the setting off. |

To remove the overlays from the server: `rm -f /etc/apache2/conf.d/userdata/*/2_4/ictulopez/overlay.livelopez.gov.ph/lgu-overlays.conf /etc/nginx/conf.d/users/ictulopez/overlay.livelopez.gov.ph/lgu-overlays-ws.conf`, `systemctl reload nginx`, then `/usr/local/cpanel/scripts/rebuildhttpdconf && /usr/local/cpanel/scripts/restartsrv_httpd`, `systemctl disable --now lgu-overlays`, and delete the subdomain in cPanel and the DNS record in Cloudflare. The saved settings stay in `/var/lib/lgu-overlays` until you delete that folder.

## Online version (static, no control panel)

The `static/` folder is a hosted copy of the lower third that runs without the Node server, so OBS can load it from anywhere. It has no control panel, no logo upload and no Facebook import. Its content comes from **`static/config.json`**.

### Deploy to Vercel (one time)

1. Push this repo to GitHub.
2. At <https://vercel.com>, **Add New → Project**, import the repo, and deploy. `vercel.json` already sets everything up, so leave the settings as they are.
3. You get a URL like `https://sb-overlays.vercel.app`.

### Use it in OBS

Browser source → URL `https://<your-project>.vercel.app/`, Width **1920**, Height **1080**.

To animate it in and out, show or hide the source in OBS. Tick "Refresh browser when scene becomes active" if you want the slide-in each time.

### Change the text, colours or ticker

Edit `static/config.json` (usual) or `static/config-sb.json` (SB session) on GitHub (pencil icon → edit → **Commit changes**). Vercel redeploys in about 30 seconds, and the overlay picks up the change within a minute without refreshing OBS.

To change the logo, replace `static/assets/logo.png`.

One OBS source can override the config with URL parameters (`live`, `title`, `sub` for the second line, and `ticker`, repeated for each line):

```
https://<your-project>.vercel.app/?title=SPECIAL%20SESSION&live=LIVE&sub=Sangguniang%20Bayan%20ng%20Lopez&ticker=First%20line&ticker=Second%20line
```

### Preview locally before pushing

```bash
npm run preview:static
```

Then open <http://localhost:3001/?preview> (the `?preview` adds a checkerboard background so you can see the overlay).
