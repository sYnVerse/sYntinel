# sYntinel

Real-time 3D globe visualization of global service outages and infrastructure health.

![sYntinel-small](https://github.com/user-attachments/assets/43fcc3b1-2a4e-46a1-a759-88b6035b7921)

## Features

- **Interactive 3D Globe** — color-coded columns show service status at a glance
  - 🔴 **Down** — red columns, high altitude
  - 🟠 **Degraded** — orange columns, medium altitude
  - 🟢 **Operational** — green columns, low altitude
- **System Monitor Dashboard** — radar pulse status indicator, 24-hour uptime timeline grid, latency metrics, and live incident log feed
- **Outage Disaster Simulator** — trigger simulated global catastrophe scenarios:
  - ☀️ Solar Flare (global collapse)
  - 🌐 DNS Backbone Collapsed
  - ☁️ AWS Cloud Core Outage
- **Focus Mode** - full-screen system monitor dashboard for distraction-free monitoring
- **Live Public Status Feeds** — zero-config real-time monitoring out of the box via:
  - Atlassian Statuspage v2 (GitHub, Cloudflare, OpenAI, Anthropic, Vercel, Discord, DigitalOcean, Figma, Zoom, Twilio, Linear, Reddit)
  - [Google Cloud Status](https://status.cloud.google.com/)
  - [Georgia Tech IODA](https://ioda.inetintel.cc.gatech.edu/) BGP/internet outage alerts
- **Optional Paid API Integration** — also supports [Pingdom](https://www.pingdom.com/) and [StatusGator](https://statusgator.com/) APIs, with a built-in simulation engine as fallback

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Angular 19, TypeScript |
| 3D Visualization | [globe.gl](https://globe.gl/) + Three.js |
| Backend / Edge | Cloudflare Workers |
| Styling | Vanilla CSS with glassmorphism & micro-animations |
| Fonts | JetBrains Mono, Outfit (Google Fonts) |

## Getting Started

### Prerequisites

- Node.js 18+
- npm

### Install

```bash
npm install
```

### Development

The Angular dev server proxies `/api` to Wrangler on port 8787, so **both processes must be running**:

```bash
# Terminal 1 — Angular dev server
npm start

# Terminal 2 — Cloudflare Worker (serves /api/outages)
npx wrangler dev
```

Alternatively, build and run everything through Wrangler on a single port:

```bash
npm run preview
```

### Production Build & Deploy

```bash
npm run deploy
```

This runs `ng build --configuration production` followed by `wrangler deploy`.

### Preview URLs

Pushing to a non-production branch or opening a pull request automatically deploys a `*.workers.dev` Preview URL via Cloudflare Workers Builds (`X-Robots-Tag: noindex`), while production remains served only on its custom domain (`workers_dev: false`, `preview_urls: true`).

To manually publish a branch preview from the CLI:

```bash
npm run deploy:preview
```

## API Configuration

sYntinel ships with **live public feeds enabled by default with zero secrets required**. When no paid monitoring tokens are configured, `/api/outages` aggregates Statuspage v2 summaries, Google Cloud Status incidents, and Georgia Tech IODA outage alerts in parallel (edge-cached for 60 seconds via Cloudflare Workers `caches.default`), returning `X-sYntinel-Mode: live` and `X-sYntinel-Provider: public-feeds`.

To override the default public feeds with your own private monitoring account, add your tokens as Wrangler secrets (either name works for each provider):

```bash
npx wrangler secret put PINGDOM_API_KEY
# or: npx wrangler secret put PINGDOM_API_TOKEN

npx wrangler secret put STATUSGATOR_API_KEY
# or: npx wrangler secret put STATUSGATOR_API_TOKEN
```

For local development, create a `.dev.vars` file in the project root:

```bash
PINGDOM_API_KEY=your_pingdom_bearer_token
# STATUSGATOR_API_KEY=your_statusgator_bearer_token
```

Provider precedence for `/api/outages`:
1. Disaster simulator override when `?simulate=<preset>` is specified (`solar-flare`, `global-dns`, `aws-collapse`).
2. Configured paid provider (`PINGDOM_API_KEY` / `STATUSGATOR_API_KEY`), falling back to public feeds if the request fails.
3. Free live public feeds (Statuspage v2, Google Cloud Status, IODA), cached for 60 seconds.
4. Built-in simulation engine only if all upstream feeds fail.

## Project Structure

```
src/
├── workers.ts                          # Cloudflare Worker — /api/outages endpoint
├── geolocation.ts                      # Text & coordinate geolocation helpers
├── providers/
│   ├── icons.ts                        # Shared status color, truncation & icon lookup
│   ├── statuspage.ts                   # Atlassian Statuspage v2 feed adapter
│   ├── gcp-status.ts                   # Google Cloud Status incidents adapter
│   ├── ioda.ts                         # Georgia Tech IODA outage alerts adapter
│   └── public-feeds.ts                 # Parallel public feed aggregator
├── app/
│   ├── app.component.*                 # Root component — focus mode, sidebar wiring
│   ├── outage.models.ts                # GlobeOutagePoint interface
│   ├── globe-map.models.ts             # Globe data types
│   ├── globe-view/                     # 3D globe (globe.gl + Three.js)
│   ├── outage-sidebar/                 # Sidebar — monitor widget, outage list, simulator
├── environments/
│   ├── environment.ts                  # Dev config
│   └── environment.production.ts       # Prod config
proxy.conf.json                         # Dev proxy → Wrangler
wrangler.jsonc                          # Cloudflare Workers config
```

## Credits

Based on the original real-time globe visualization concept by [cppshane](https://github.com/cppshane).

## License

See repository for license details.
