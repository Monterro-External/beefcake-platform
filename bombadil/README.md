# Bombadil

Property-based testing of the tenant surface with
[Bombadil](https://github.com/antithesishq/bombadil): it types, clicks and
resizes at random and checks rules after every step. One specification per
BCPLA Spec, its properties named after the acceptance criteria
(`BCPLA-85.ts`, rules and sources in `BCPLA-85.rules.md`).

## Run

```bash
npm run db:reset -- --scale small
npx tsx bombadil/setup.ts                 # intent box on for Puls Träning, notice acknowledged, writes .generated/fixture.json
npm run aspire:start                       # or /start-site; the site on :3000
mkdir -p bombadil/out
npx bombadil browser test --headless --time-limit 10m --width 1280 --height 800 \
  --cookie 'beefcake_dev_persona=<userId from setup>; Path=/' \
  --allow-url 'http://localhost:3000/app*' \
  --output-path bombadil/out/run.bin --output-path-overwrite \
  http://localhost:3000/app bombadil/BCPLA-85.ts > bombadil/out/run.log 2>&1
grep -E 'was violated|^Test finished' bombadil/out/run.log
```

Exit code 2 means a property was violated; the log shows the state that broke
it. `npx bombadil browser inspect bombadil/out/run.bin` replays the run with a
screenshot per state. Headed mode shows an empty window: the page under test
runs in a hidden tab.

The run confirms intent cards, so it writes freezes and members into
`data/beefcake.db`; reseed afterwards. Check the specification with
`npx tsc -p bombadil` (the root typecheck leaves this folder out, as the
fixture is generated per machine).
