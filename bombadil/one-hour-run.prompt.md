Kör egenskapsbaserade tester i en timme mot hela Beefcake och rapportera vad som går sönder. Bombadil kör webbläsarytorna: tenant-ytan /app, medlemsytan /me och admin-ytan /admin. Bombadil kan inte köra ett HTTP-API, så API:t testas med fast-check. Börja från scratch: ny databas och egna specifikationer, skrivna utifrån appen och dokumentationen. Utgå inte från några befintliga Bombadil-specar i bombadil/. Du ska inte rätta någon kod, bara hitta fel och avgöra vilka som är riktiga.

Läs först:
- Bombadils dokumentation: https://github.com/antithesishq/bombadil och `npx bombadil browser test --help`. Paketet `@antithesishq/bombadil` är redan installerat. Typerna i node_modules/@antithesishq/bombadil visar API:t: always, eventually, extract, actions och standardegenskaperna.
- .agents/skills/verify-beefcake/SKILL.md och features/README.md bredvid den. Där står hur sajten startas med ny databas och hur personas fungerar (cookien beefcake_dev_persona). Där står också att e2e-sviten aldrig får köras samtidigt.
- docs/agents/rules.md, docs/domain-glossary.md och src/lib/session.ts (PERMISSIONS). Det är reglerna som har orsakat incidenter, orden appen använder och vem som får göra vad.

Steg 1, ny sajt med ny databas:
- Om en AppHost redan kör från den här checkouten, stoppa den med `aspire stop`. Det är min och det är okej.
- Starta med `node .agents/skills/verify-beefcake/scripts/launch.mjs --reset`. Den sparar en kopia av data/beefcake.db, seedar en ny liten databas och väntar tills sajten är redo.
- Kör `node .agents/skills/verify-beefcake/scripts/doctor.mjs` och se att den går igenom.

Steg 2, egna specifikationer i bombadil/out/, som git ignorerar:
- Klicka först igenom ytorna själv med Playwright, som varje persona, och anteckna vad som finns. Skriv sedan specarna.
- En spec per yta eller en gemensam, som du tycker. Ta med:
  - Bombadils standardegenskaper: inga HTTP-felkoder, inga ohanterade undantag eller promise-fel och inga konsolfel.
  - Egenskaper som går att se i DOM:en och som du kan härleda ur reglerna och ordlistan. Skriv för varje egenskap varifrån den kommer. Exempel på sådant som borde hålla:
    - ingen annan tenants data syns
    - bannern visar rätt persona och roll
    - belopp visas med valuta och aldrig som NaN eller undefined
    - en roll ser inga åtgärder som den saknar behörighet till
  - Åtgärder som når appens funktioner, inte bara slumpklick.
- Kontrollera specarna med tsc innan du kör.

Steg 3, API:t med fast-check:
- Installera med `npm install --no-save fast-check`, så att package.json inte ändras. Lägg testerna i bombadil/out/api/.
- Hitta alla route handlers med `find src/app -name route.ts`. Idag är det /me/calendar, /app/intent/ask, /app/intent/usage och /app/reports/export/[report]. Läs varje handler och skriv egenskaper som anropar den över HTTP på :3000, med persona-cookies för olika roller och tenants. Exempel på sådant som borde hålla:
  - inget svar är 5xx, vilken indata det än får
  - en tenant eller roll får aldrig ut en annan tenants data, inte ens med id:n från den andra tenanten i anropet
  - utan behörighet svarar handlern med ett fel och läcker inga data
  - en export innehåller bara rader från den egna tenanten
- Server actions i src/app/actions/ är också API:t. Når du dem inte säkert över HTTP räcker det att webbläsarkörningarna når dem. Säg i rapporten vilka actions som nåddes och vilka som inte gjorde det.

Steg 4, körningarna. Kör dem efter varandra, inte parallellt, eftersom de delar databasen. Den sammanlagda körtiden ska vara omkring 60 minuter. Fördela den själv över:
- /app med flera roller på Puls Träning, och som ägare på Nordic Fitness Group för volymen
- /me som medlem
- /admin som beefcake-admin
- en kort körning i mindre fönster, under 768 px bredd
- API-egenskaperna, med så många slumpade fall som hinns på cirka 10 minuter

Personas hittar du med `personaFor()` och `memberLogin()` i tests/e2e/helpers, eller i users-tabellen. Använd aldrig hårdkodade id:n. Begränsa varje körning med `--allow-url` till sin egen yta och kör med --headless.

Ramar:
- Starta aldrig en andra AppHost. Sajten ska bara köra på :3000.
- Skriv branch och HEAD i rapporten. Byt inte branch.
- Inga commits, ingen push och inga Linear-ärenden om jag inte ber om det.
- Använd den falska intent-motorn, som är standard. Ingenting ska skickas till TypeSafe eller Grunden.
- Avsluta med `node .agents/skills/verify-beefcake/scripts/cleanup.mjs`. Den stoppar AppHost och lägger tillbaka min databas. Starta sedan sajten igen med /start-site.

När något larmar:
1. Spela upp Bombadil-körningen med `npx bombadil browser inspect`, eller ta fast-checks krympta motexempel. Läs serverloggen för samma tid med `aspire logs web --apphost aspire-apphost/apphost.mts` och `aspire otel traces web`.
2. Avgör om felet ligger i appen eller i egenskapen. Läs koden bakom beteendet innan du bestämmer dig. En egenskap kan larma fast appen gör rätt.
3. Skriv ner de minsta stegen som återskapar felet. Kolla gärna med Playwright att stegen ger samma fel.
4. Kör vidare. Ett larm ska inte stoppa resten av timmen.

Leverans:
- bombadil/out/report.md med:
  - en tabell över körningarna: yta eller endpoint, persona, spec, minuter, antal tillstånd eller fall och utfall
  - varje larm med klassning (fel i appen, fel i egenskapen eller oklart), steg för att återskapa det, en skärmbild och var i koden felet sitter
  - fel i serverloggen som ingen egenskap fångade
  - vilka egenskaper som är värda att lägga in i repot
  - vad du inte hann eller inte kunde köra, och varför
- Publicera rapporten som en privat artifact och ge mig länken.
- Svara på svenska med kort text: inga tankstreck, inga fetstilta rubriklistor.
