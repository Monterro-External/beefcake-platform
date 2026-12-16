---
name: start-site
description: Use when asked to start, run or open the site locally. Starts it through the Aspire AppHost and lists every link (Aspire dashboard, web, tenant, member and admin surfaces, local Langfuse and its login), and the same links on the tailnet when it is published there.
---

# Start site

1. Run `node .agents/skills/start-site/scripts/start-site.mjs` from the repo root. It installs dependencies and seeds a small database only when they are missing, reuses an AppHost that is already running, and waits until `web` is healthy.
2. Done when the script prints `Site is up`. Relay its link list to the user verbatim, one link per line; the dashboard link carries a login token, so pass it whole.
3. When the ports are published on the tailnet (`npm run tailnet`), the script also prints the same links on this machine's Tailscale name. Relay those too: the user may be on another machine in the tailnet.

If the script fails, read `aspire-orchestration` for port conflicts and orphaned processes, and `aspire-monitoring` for the `web` logs.
