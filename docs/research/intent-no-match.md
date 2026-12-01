# When no intent fits: research for the intent box

Researched 1 December 2026 against `origin/feature/bcpla-85-intent-box` (`src/domain/intents.ts`), ADR-0010 and the glossary. Numbers in brackets are sources.

## Summary

Recommendation:

1. Keep the on-topic check for off-topic and nonsense phrases.
2. Add **signposts** (the literature's decoy or out-of-scope intents): known on-topic tasks we don't support (give notice, book a class, overdue payments), described like intents but never given an intent card. `buildQuestions` already takes a wider `catalogue`.
3. Add one **"Something else"** option as a catch-all behind the signposts, not instead of them: models avoid "none of the above" [5][6].
4. Write each `when` as: the task, the words staff type, and "not this: …" naming the nearest neighbour.
5. Put tenant views in a **separate** question, used only for an "Open <page>" fallback.
6. Set cut-offs from risk against coverage per intent and language, after a calibration check. Keep a held-out part of the phrase set.
7. Keep our own TypeScript descriptions as the single source; borrow WebMCP's tool shape, not schema.org `Action`.

## 1. No match

- **(b) Cut-offs on the top probability.** In CLINC150, a cut-off on the classifier's top probability gave BERT 96.2% in-scope accuracy but only 52.3% out-of-scope recall [1]. Probabilities over a closed set add up to 1, so a confident wrong pick looks like a right one. Rasa adds a margin check, falling back when the top two differ by less than `ambiguity_threshold` [8]. That catches "torn between two", not a confident pick of the nearest intent for a task outside the catalogue, such as "book Erik on spinning". (The 1 December miss "vis mettes medlemskab" → Cancel is a different failure: an in-catalogue ask, Show a subscription, losing to a neighbour. Its remedy is the description, section 2.)
- **(a) An explicit "none of these" option.** CLINC150's `oos-train` (a 151st class trained on out-of-scope examples) gave 40.3% out-of-scope recall. More out-of-scope examples raised that to 59.2% [1]. For LLMs, a bare "none" option is weak: it harmed accuracy and calibration, and the model was "strongly biased against using this option" [5]; across 28 LLMs, accuracy fell 30–50% when "none of the above" was right [6]; ChatGPT labels many out-of-domain asks as known intents [3].
- **(c) A separate gate question.** CLINC150's `oos-binary` [1], and today's design. It works for off-topic text, not for on-topic asks outside the catalogue.
- **(d) Signposts (decoy intents).** Rasa recommends an `out_of_scope` intent trained on *known* out-of-scope requests [7]. CLINC150 shows that specific out-of-scope examples raise recall [1]. Arora et al. found that LLMs detect out-of-scope asks better with "fine grained labels and smaller label spaces" [2]. A signpost gives the model a correct, named option instead of an abstract "none".

**Probabilities.** Each new option takes probability mass, so right intents score lower and `appear` 0.40 may hide correct intent cards. The hosted decision model's calibration is unknown; measure it (section 4).

**Risks.** A signpost or "Something else" can swallow real asks ("ta bort frysningen" is End a freeze, not give notice), and more options lower accuracy [2][3]. Keep signposts few, contrast them with their neighbours, and add must-pass phrases next to each signpost.

**Recommendation.**
- Add `SIGNPOSTS` beside `INTENTS` (`id`, `name`, `when`; no fields, no roles) and pass `[...catalogue, ...SIGNPOSTS, SOMETHING_ELSE]` to `buildQuestions`.
- In `rankIntents`, show no intent card when the top option is a signpost or "Something else".
- Re-measure `INTENT_THRESHOLDS.appear`. Add a margin cut-off only if the measurement shows torn-between-two errors.

## 2. Descriptions written like skills

**Sources.** Descriptions are "by far the most important factor": say what, when and when not, in "at least 3–4 sentences" [9]. Avoid overlap; small edits gave large gains [10]. Use the key terms users say, under 1,024 characters [11][12]. For nuanced classes, "say in the prompt what sets each one apart" [4]. Apply the "intern test" [13]. The routing guide accepts at most a 5–10% drop for non-primary languages [4], so measure per language.

**Recommendation.** Write every `when` in `INTENTS` (and in `SIGNPOSTS`) to one template:

1. One sentence on the task, in the glossary's words.
2. "Staff may write: …" followed by the verbs and nouns they actually type in each language, taken from the phrase set (for example *frys, pausa, säga upp, opsig, vis*).
3. "Not this task: <neighbour> (that is <other intent or signpost>)."

Keep it to 3–5 sentences. Show a subscription and the give-notice signpost name each other; so do Freeze and End a freeze. A unit test in `tests/unit/` can check that listed neighbours are named.

## 3. A map of tenant views

The branch has eleven tenant views: Overview, Members, a member, New member, Classes, a class, Payments, a payment run, Access, Reports, Settings.

**Sources.** OpenAI suggests fewer than 20 functions per turn [13]; Anthropic says selection "degrades once you exceed 30–50 available tools" [12]. From 5 to 40 known intents, ChatGPT fell from 89.1 to 69.4 accuracy and out-of-domain recall from 88.9 to 32.8 [3]; out-of-scope detection degrades faster than in-scope accuracy [2]. Anthropic suggests a hierarchy past 20 classes [4]. I found no primary source on LLM routing to pages specifically.

**Recommendation.**
- Don't add views to `INTENT_QUESTION`: it would more than double the options and make "Open Members" a neighbour of Find a member.
- Add a `VIEWS` constant (name, path, area, `when`) and a second `choice` question, `VIEW_QUESTION`, in `buildQuestions`, with the views plus "No page".
- Add `rankViews()`, used only when `rankIntents` returns nothing after an on-topic yes, offering one "Open <page>" link. Opening a page changes nothing, so its cut-off can be lower than `appear`.
- Signposts then get a useful answer: "book Erik on spinning" → "Open Classes".

## 4. Using measurement data later

**Sources.** Modern networks are often miscalibrated; check with a reliability diagram and Expected Calibration Error (ECE), and note temperature scaling "does not affect the model's accuracy" [14]. Selective classification trades coverage (share of asks with an intent card) against selective risk (error rate among them); SGR picks the lowest cut-off whose error bound stays under a target [15]. Start from 20–50 real failures, test should and should-not cases, use pass^k for consistency [16]; prioritise volume and score on a held-out set [17][10].

**Recommendation.**

- **Cut-offs.** Plot risk against coverage per intent and language. Pick `appear` as the lowest value keeping wrong intent cards under a target (say 5%) with every must-pass phrase passing. Allow a per-intent override in `INTENT_THRESHOLDS` only when curves clearly differ.
- **Calibration.** Reliability diagram and ECE for `INTENT_QUESTION` per language. An order-preserving remap equals moving the cut-off [14].
- **Rewrite or move?** Errors piled on one pair (Show → Cancel) mean rewrite the descriptions. Right picks at low probability, or errors spread evenly, mean move the cut-off. Never both in one pull request.
- **How much.** With 0 errors in n phrases, the 95% upper bound on the error rate is about 3/n: 6% at 50 per language, 3% at 100. A 5% target needs 60+ card phrases and as many no-card phrases per language.
- **Held-out split.** About 70% tuning, 30% held-out, per language and phrase kind. Tune only on the tuning part; report the held-out score before merge without reading it per phrase. Dismissed and corrected outcomes (Langfuse, `intent.dismissed`) become new phrases; costly ones become must-pass.
- **Limit.** Outcomes measure precision only; asks that got no intent card are invisible.

## 5. A format for intents and views

**Sources.** schema.org `Action` has `name`, `description`, `target` (`EntryPoint` with `urlTemplate`, `httpMethod`) and `object` [18]; things list `potentialAction`, with inputs as `<property>-input` `PropertyValueSpecification`s (`valueRequired`, `valueName`, `valueMaxLength`), e.g. `query-input: "required name=q"` [19]. Google recommends JSON-LD in a `<script>` tag, injected or static [20]. WebMCP is a W3C WebML Community Group draft (29 November 2026), "not on the W3C Standards Track" [21]; a tool has `name`, `description`, a JSON Schema `inputSchema`, and hints such as `readOnlyHint` and `consequentialHint` [21]. Chrome runs an origin trial from 149, "subject to change" [22].

**Fit.** schema.org maps only name → `name` and `when` → `description`. It has no place for option criteria, field kinds, the mentioned question, roles or kind, and its verbs (`UpdateAction`) don't fit freezing a subscription. JSON-LD serves crawlers; the tenant surface is behind sign-in. WebMCP fits better: JSON Schema inputs, and hints that match know and do. One typed definition *can* be rendered into the page and imported by the route handler, but the server should import the module, never read a page.

**Recommendation.**
Keep `INTENTS`, `SIGNPOSTS` and `VIEWS` in `src/domain/intents.ts` as the single source. Borrow WebMCP's shape (name, description, JSON-Schema-like fields, read-only from `kind`) so a `registerTool` export can be generated later. Don't adopt schema.org or emit JSON-LD now.

## Open questions

1. Does the vendor's decision model return calibrated probabilities, and does adding options change them the same way in all five languages?
2. Which out-of-catalogue tasks become signposts first? The 1 December measurement and early dismissed outcomes should decide.
3. Should "Something else" exist at all if the signposts cover the known gaps? Measure the catalogue with and without it.
4. What is the target rate of wrong intent cards, and is it the same for do and know intents?
5. How do we capture missed asks in real use, for example a staff user who types, gets no intent card, then opens a page within seconds?
6. Is the "Open <page>" fallback part of BCPRO-159, or a new product ticket?

## Sources

1. Larson et al. 2019, "An Evaluation Dataset for Intent Classification and Out-of-Scope Prediction", EMNLP. https://arxiv.org/abs/1909.02027 (numbers read from https://ar5iv.labs.arxiv.org/html/1909.02027; the ACL PDF did not parse)
2. Arora, Jain, Merugu 2024, "Intent Detection in the Age of LLMs", arXiv:2410.01627. https://arxiv.org/html/2410.01627v1
3. Wang et al. 2024, "Beyond the Known: Investigating LLMs Performance on Out-of-Domain Intent Detection", arXiv:2402.17256. https://arxiv.org/html/2402.17256v2
4. Anthropic, "Ticket routing". https://platform.claude.com/docs/en/about-claude/use-case-guides/ticket-routing
5. Kadavath et al. 2022, "Language Models (Mostly) Know What They Know", §3.1. https://arxiv.org/abs/2207.05221
6. Tam et al. 2025, "None of the Above, Less of the Right", arXiv:2503.01550. https://arxiv.org/abs/2503.01550
7. Rasa, "Fallback and Human Handoff". https://legacy-docs-oss.rasa.com/docs/rasa/fallback-handoff
8. Rasa, "Components: FallbackClassifier". https://legacy-docs-oss.rasa.com/docs/rasa/components/
9. Anthropic, "Define tools: best practices for tool definitions". https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools
10. Anthropic, "Writing effective tools for agents". https://www.anthropic.com/engineering/writing-tools-for-agents
11. Anthropic, "Skill authoring best practices". https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
12. Anthropic, "Tool search tool". https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool
13. OpenAI, "Function calling: best practices". https://developers.openai.com/api/docs/guides/function-calling
14. Guo et al. 2017, "On Calibration of Modern Neural Networks", ICML. https://arxiv.org/abs/1706.04599
15. Geifman & El-Yaniv 2017, "Selective Classification for Deep Neural Networks", NeurIPS. https://arxiv.org/abs/1705.08500
16. Anthropic, "Demystifying evals for AI agents". https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents
17. Anthropic, "Create strong empirical evaluations". https://platform.claude.com/docs/en/test-and-evaluate/develop-tests
18. schema.org, "Action". https://schema.org/Action
19. schema.org, "Potential Actions". https://schema.org/docs/actions.html
20. Google Search Central, "Intro to structured data". https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data
21. W3C WebML CG, "WebMCP" draft report. https://webmachinelearning.github.io/webmcp/
22. Chrome for Developers, "WebMCP". https://developer.chrome.com/docs/ai/webmcp

Not fetched: Google Dialogflow's fallback intent page redirected and was not read, so it is not cited. The rule that 0 errors in n gives a 95% upper bound of about 3/n is plain binomial arithmetic, (1−p)^n = 0.05; the PubMed source for it could not be loaded.
