# MCP hub (spike)

Spike for BCPRO-160: one MCP endpoint in front of Beefcake and its add-ons. Its
own package; nothing in the site depends on it.

- `src/hub.mts`: the hub. Republishes each system's tools (prefixed,
  `beefcake_…`, `sats_…`) and skills (`skill://sats/…`), turns a Beefcake
  member id into the system's own id (`fixtures/id-map.json`), serves one view
  of its own (`member_overview`), and shows what is connected at `/`.
- `src/beefcake.mts`: Beefcake as a system under the hub. Find a member, show a
  member, show a subscription, the intent box's do and change intents as cards
  (below), and one skill. It reads through the site's repositories with a
  `TenantScope`, bound to one tenant by `BEEFCAKE_TENANT`, and writes nothing.
- `src/mock-sats.mts`: Sats, a mock add-on in harvest mode. Two read-only tools
  over `systems/sats/data.json`, two writes (book a session, cancel a booking,
  kept in memory until the mock restarts) and one skill.
- `views/member-overview.html`: the hub's view, in Beefcake's design tokens and
  component styles. `http://localhost:3400/preview/member-overview` shows it
  without a chat; its buttons change nothing there.
- `src/pages.mts`: the hub's own pages in the same look. On the page at `/`,
  each skill and the view is a link that opens it as a chat gets it: a skill
  with its name and description, the text it reads and its files.
- `src/check.mts`: connects to the hub as a chat host would and asserts on all
  of the above, tenant isolation included.

## Run

```bash
npm run db:reset -- --scale small --today "$(date +%F)"    # in the repo root: the check names seeded members; today, so Beefcake's days match the mock's
npm ci                               # here
BEEFCAKE_TENANT=ten_0000007 npm run system:beefcake    # :3402, Puls Träning
npm run mock:sats                    # :3401
npm run hub                          # :3400, page at http://localhost:3400/
npm run check                        # needs all three running
```

The hub and the mock in containers: `docker compose -p beefcake-mcp-hub up --build`
(`compose.yaml` says how Beefcake is started next to them). With the site under
Aspire: `MCP_HUB=on npm run aspire:start` from the repo root.

## In Claude Desktop

Claude Desktop starts a local server itself and talks to it over stdio, so no
tunnel is needed. Start Beefcake and the mock first (the two lines above), then
add this to `~/Library/Application Support/Claude/claude_desktop_config.json`
under `mcpServers`, with the absolute path of this folder, and restart Claude:

```json
"beefcake-hub": {
  "command": "/usr/local/bin/node",
  "args": ["<this folder>/node_modules/tsx/dist/cli.mjs", "<this folder>/src/hub.mts", "--stdio"]
}
```

`npm run check -- stdio` runs the same command and the same checks. Over stdio
the tools are those of the systems that answered when the hub started: after
starting a system late, restart the hub in Claude.

`fixtures/id-map.json` links two members of Puls Träning to Sats customers. The
member ids are the small seed's; another scale gives other ids.

## Changing something

A tool without `readOnlyHint` is not offered to the model. The hub marks it for
the view only, and gives the model `prepare_<tool>` in its place: that changes
nothing, it opens the overview with the change filled in as a card, and staff
press its button. As the intent box works: typed words to a filled-in card,
never to a write.

A tool that needs only the member and a row's identifier is also a button on
each row (Cancel booking needs `bookingNo`, so it sits on each booking), with a
confirm step in the row. Either way the view tells the chat what was done.
Whether a host really keeps a view-only tool from the model is the host's to
honour: check it in the chat you use.

## Beefcake's intent cards

Freeze a subscription, end a freeze, register a new member and change a setting
are the intent box's own cards. Beefcake publishes one read-only tool per do and
change intent in `INTENTS` (`src/domain/intents.ts`), marked `_meta.card`; the
hub offers each as `prepare_beefcake_<intent>` and draws its answer as the
site's intent card: the area, the task, a control per field, More, the old and
new value, what Confirm would do, or the refusal. The fields come from the
intent's description and the words from its preview (`INTENT_PREVIEWS`), the
functions the site's ask uses, so a new intent in the site is a new card here.

The chat takes the intent engine's place: each value it gives is one set by
hand. Staff change a field in the view and the card is read again. A card about
a member comes on top of the member's overview; one about no member, such as a
setting, stands alone. `BEEFCAKE_ROLE` (owner unless set) picks whose intents
are offered. In the preview: `/preview/member-overview?card=prepare_beefcake_freeze_subscription&memberId=mem_000009f&months=2&reason=injury`.

Confirm is shown and not connected: the site's actions run as a signed-in user
(BCPRO-160, open question 3).

## Add a system

One entry in `hub.config.json` (`name`, `title`, `url`, and `identity.param`:
the tool parameter that holds the system's own id for a member), and its ids
in `fixtures/id-map.json`. The system publishes its skills under its own name
(`skill://<name>/…`); the hub passes skill files on unchanged, so they still
match the digests the system published. Every read-only tool that takes the
member's id shows up in `member_overview` by itself.

## Not here

- Confirming a Beefcake intent card. The card says what Confirm would do; the
  site's server actions are what does it, and they need the site's sign-in.
- Sign-in: the endpoint answers on loopback only. A chat on the internet needs
  a tunnel (`MCP_ALLOWED_HOSTS=<public host>`) and, before any real data,
  sign-in per staff user. Until then Beefcake answers for one tenant, chosen
  when it starts; in the product its tools belong in the site, running as the
  signed-in user.
- Masking of personal data in the hub. Beefcake returns what the intent box
  lets a model see about a member: name, home site and year joined.
- The view has not been rendered in a chat host: `check` proves it is served
  as an MCP App, not that it draws.
