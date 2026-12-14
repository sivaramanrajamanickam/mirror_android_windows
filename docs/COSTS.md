# Costs

**Direct mode: RM0.** No server at all; the PC's internet comes from your phone's data plan.

**Internet mode: RM0 on Cloudflare's free tiers** (checked December 2026):
* Workers free plan: 100,000 requests/day; Durable Objects are included on the free plan. A class session uses a few hundred.
* Realtime TURN (optional): the first 1,000 GB per month are free, but Cloudflare wants a payment method on file. You can skip it: without TURN, commands and files up to 25 MB are relayed through the free Worker when a direct link is blocked (each relayed 128 KB piece counts as one small Worker message; the free tier allows far more than a school day needs). Only screen mirroring then needs the direct link.
  Rough use: 720p ≈ 0.5–1 GB per hour, so ~1,000 class hours a month before any charge.
* The viewer page is served by the same worker (static assets are free).

**Mobile data:** a 720p phone screen share uses about 0.5–1 GB/hour of the phone's data in internet mode; command mode
uses almost none (the PC streams YouTube itself). When the PC is linked through the phone's hotspot/USB, the PC's
own browsing (YouTube etc.) uses the phone's data.

**Google Drive / Mozilla signing / GitHub Actions:** free.
