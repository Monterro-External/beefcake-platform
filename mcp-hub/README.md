# MCP hub (spike)

Spike for BCPRO-160: one MCP endpoint in front of Beefcake's add-ons. Its own
package; nothing in the site depends on it.

- `src/hub.mts`: the hub. Republishes each system's tools (prefixed, `sats_…`)
  and skills (`skill://sats/…`), turns a Beefcake member id into the system's
  own id (`fixtures/id-map.json`), serves one view of its own
  (`member_overview`), and shows what is connected at `/`.
- `src/mock-sats.mts`: Sats, a mock add-on in harvest mode. Two read-only tools
  over `addons/sats/data.json` and one skill.
- `src/check.mts`: connects to the hub as a chat host would and asserts on all
  of the above.

## Run

```bash
npm ci
npm run mock:sats    # :3401
npm run hub          # :3400, page at http://localhost:3400/
npm run check        # needs both running
```

In containers: `docker compose -p beefcake-mcp-hub up --build`, or with the
site under Aspire: `MCP_HUB=on npm run aspire:start` from the repo root.

## Add a system

One entry in `hub.config.json` (`name`, `title`, `url`, and `identity.param`:
the tool parameter that holds the system's own id for a member), and its ids
in `fixtures/id-map.json`. The system publishes its skills under its own name
(`skill://<name>/…`); the hub passes skill files on unchanged, so they still
match the digests the system published.

## Not here

- Sign-in: the endpoint answers on loopback only. A chat on the internet needs
  a tunnel (`MCP_ALLOWED_HOSTS=<public host>`) and, before any real data,
  sign-in per staff user.
- Masking of personal data, and Beefcake itself as a system underneath.
- The view has not been rendered in a chat host: `check` proves it is served
  as an MCP App, not that it draws.
