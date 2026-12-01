# MCP hub (spike)

Spike for BCPRO-160: one MCP endpoint in front of Beefcake and its add-ons. Its
own package; nothing in the site depends on it.

- `src/hub.mts`: the hub. Republishes each system's tools (prefixed,
  `beefcake_…`, `sats_…`) and skills (`skill://sats/…`), turns a Beefcake
  member id into the system's own id (`fixtures/id-map.json`), serves one view
  of its own (`member_overview`), and shows what is connected at `/`.
- `src/beefcake.mts`: Beefcake as a system under the hub. Find a member, show a
  member, show a subscription, and one skill. It reads through the site's
  repositories with a `TenantScope`, bound to one tenant by `BEEFCAKE_TENANT`.
- `src/mock-sats.mts`: Sats, a mock add-on in harvest mode. Two read-only tools
  over `systems/sats/data.json` and one skill.
- `src/check.mts`: connects to the hub as a chat host would and asserts on all
  of the above, tenant isolation included.

## Run

```bash
npm run db:reset -- --scale small    # in the repo root: the check names seeded members
npm ci                               # here
BEEFCAKE_TENANT=ten_0000007 npm run system:beefcake    # :3402, Puls Träning
npm run mock:sats                    # :3401
npm run hub                          # :3400, page at http://localhost:3400/
npm run check                        # needs all three running
```

The hub and the mock in containers: `docker compose -p beefcake-mcp-hub up --build`
(`compose.yaml` says how Beefcake is started next to them). With the site under
Aspire: `MCP_HUB=on npm run aspire:start` from the repo root.

`fixtures/id-map.json` links two members of Puls Träning to Sats customers. The
member ids are the small seed's; another scale gives other ids.

## Add a system

One entry in `hub.config.json` (`name`, `title`, `url`, and `identity.param`:
the tool parameter that holds the system's own id for a member), and its ids
in `fixtures/id-map.json`. The system publishes its skills under its own name
(`skill://<name>/…`); the hub passes skill files on unchanged, so they still
match the digests the system published. Every read-only tool that takes the
member's id shows up in `member_overview` by itself.

## Not here

- Sign-in: the endpoint answers on loopback only. A chat on the internet needs
  a tunnel (`MCP_ALLOWED_HOSTS=<public host>`) and, before any real data,
  sign-in per staff user. Until then Beefcake answers for one tenant, chosen
  when it starts; in the product its tools belong in the site, running as the
  signed-in user.
- Masking of personal data in the hub. Beefcake returns what the intent box
  lets a model see about a member: name, home site and year joined.
- The view has not been rendered in a chat host: `check` proves it is served
  as an MCP App, not that it draws.
