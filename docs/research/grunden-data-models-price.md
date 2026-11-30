# Grunden: data handling, models and price

Research for BCPLA-61. Read on 2026-11-30 from Grunden's own pages only. Every
fact carries its URL. Swedish quotes are left in Swedish with a gloss.
Nothing here was tested with an API key; the only call made to the API was the
public `GET /v1/models`.

Vendor: Grunden AI AB, reg. no. 559341-9129, Solna, Sweden.

## Sources and how they were reached

| Page | URL | Reached |
|---|---|---|
| Marketing site, trust page | https://grunden.ai/trust/ | yes |
| Privacy policy (site), in effect 2026-09-21 | https://grunden.ai/privacy-policy/ | yes |
| DPA (site), "Last updated: 20260915" | https://grunden.ai/dpa/ | yes |
| DPA (docs host), "Version 1.0" | https://core.grunden.ai/dpa (also where `https://grunden.ai/dpa` without the slash redirects) | yes |
| Privacy policy (docs host), in force 2026-04-21 | https://core.grunden.ai/privacy | yes |
| Sub-processor list | https://core.grunden.ai/sub-processors | yes |
| Terms of service, in force 2026-11-22 | https://core.grunden.ai/terms | yes |
| AI Act page | https://core.grunden.ai/ai-act | yes |
| Models and API price list, "Last updated 2026-11-30 20:52" | https://grunden.ai/models/ | yes |
| Developers page | https://grunden.ai/developers/ | yes |
| Docs: chat, models, API reference, guides, compliance | https://core.grunden.ai/docs/kapaciteter/chat, `/docs/modeller`, `/docs/api`, `/docs/guider`, `/docs/compliance` | yes |
| Machine-readable docs | https://grunden.ai/llms.txt, https://core.grunden.ai/llms-full.txt | yes |
| OpenAPI 3.1 spec, version 2.0.0 | https://api.grunden.ai/openapi.json | yes |
| Live model list | https://api.grunden.ai/v1/models | yes |
| Trust Center | https://trust.grunden.ai | page loads, but it is a script-rendered app and no content could be read |
| Interactive API reference | https://core.grunden.ai/docs/api/reference | not read; the docs say it is generated from the OpenAPI spec above |

Grunden publishes **two different DPAs and two different privacy policies**, one
set on the marketing site and one on the docs host. They disagree on retention
and on the sub-processor list (below). Which one binds an API customer is not
stated on either page.

## 1. Where prompts are processed, retention, sub-processors, training

### Location

Sweden, on Grunden's own GPUs rented from Swedish hosting companies. The earlier
note "runs in Stockholm" is confirmed by one source; the contractual wording is
"EU/EEA".

- "All processing of Customer Content takes place on infrastructure located
  within the EU/EEA. Features enabling third-country processing are disabled by
  default at organisation level and may be enabled only on the Customer's
  written instruction for a specific account." and "no Customer Content is
  transferred outside the EU/EEA under any circumstances." (DPA §5.1, §5.2,
  https://grunden.ai/dpa/)
- "Every model on this page runs in Sweden and can be used in production."
  (https://grunden.ai/models/)
- "All inferens och lagring inom EU (Stockholm). Inga tredjelandsöverföringar."
  (all inference and storage within the EU, Stockholm; no third-country
  transfers) (https://core.grunden.ai/llms-full.txt)
- "Inference runs on latest-generation hardware in Sweden." (Terms §2,
  https://core.grunden.ai/terms)
- Looser wording on the developers page: "On our GPU clusters in Nordic data
  centres, in the region defined in your contract."
  (https://grunden.ai/developers/). Which regions exist besides Sweden is not
  stated.
- One exception in the docs-host DPA, for optional tools we do not use: "When a
  user activates web_search the search string is sent to SearXNG, which proxies
  to DuckDuckGo, Bing, Wikipedia and Startpage — several of which are
  US-hosted." (§6, https://core.grunden.ai/dpa). The chat completions request
  schema in the OpenAPI spec has no such tool; whether this applies to the API
  at all is not stated.

### Retention

The earlier note "retention not stated" is out of date: retention is stated, but
the two document sets contradict each other on whether prompt content is stored.

- Site DPA: "Customer Content is processed transiently and not stored beyond
  what this DPA permits. Operational and security logs per Section 10.2."
  (Appendix A) and "Operational and security logs are retained for 30 days and
  then deleted." and "Upon termination of the agreement, Grunden shall delete all
  personal data processed under this DPA within thirty (30) days" (§10.2,
  https://grunden.ai/dpa/)
- Docs-host privacy policy: "Chat and API content: prompts and responses are
  stored to provide you with history and for internal debugging. Content is not
  used to train models." (§2) with "Chat history: until you delete it or the
  account. Request logs: 30 days. Security incident logs: up to 12 months."
  (§5, https://core.grunden.ai/privacy)
- Docs-host DPA: "On termination, data is deleted within 30 days, except
  accounting data retained 7 years per BFL." and "Daily database backups with
  7-day retention." (§10, §7, https://core.grunden.ai/dpa)
- Docs compliance page: "Text is never persisted — temp files in RAM (/dev/shm),
  deleted immediately after processing." (https://core.grunden.ai/docs/compliance).
  The page does not say which endpoint this sentence covers.
- Idempotent retries: "samma nyckel inom 24h returnerar cache:ad response utan ny
  debitering" (same key within 24 h returns the cached response)
  (https://grunden.ai/llms.txt), while the OpenAPI spec says "Svarskroppen
  replay:as inte" (the response body is not replayed) and that a retry gets 409
  (https://api.grunden.ai/openapi.json). Only relevant if we send
  `Idempotency-Key`; the proof of concept does not.

Not stated anywhere: whether the 30-day "operational and security logs" or
"request logs" contain prompt text, and whether "stored ... for internal
debugging" applies to API calls made with a key or only to the web chat.

### Sub-processors

The earlier note "one sub-processor in Switzerland" is confirmed: Proton AG,
email only. The full list differs between the two DPAs.

Site DPA, Appendix B (https://grunden.ai/dpa/):

| Sub-processor | Location | Purpose as quoted |
|---|---|---|
| GleSYS AB | Sweden | "Provision and operation of the GPU infrastructure on which the AI inference services run. Only sub-processors in the Customer Content data path" |
| Mollie B.V. | Netherlands | "Payment processing. Billing data only ... no access to Customer Content." |
| Proton AG | Switzerland | "E-mail and support communication. Contact and support data only ... no access to Customer Content." Transfer mechanism: "Adequacy decision (Switzerland)" |
| GleSYS AB | Sweden | "DNS services for Grunden's own operations" |

Docs-host DPA §5, the sub-processor page and the docs-host privacy policy §4 list
four suppliers, adding **AI Iron AB**, "GPU infrastructure", Sweden, and describe
GleSYS as "Production server, GPU, standby machine, operations access,
telemetry, DNS" (https://core.grunden.ai/sub-processors,
https://core.grunden.ai/dpa). AI Iron AB is absent from the site DPA.

History on the sub-processor page: "2026-11-26 — Hugging Face Inc. removed from
the list: we only download open model weights from it, and no personal data is
shared." and "2026-11-09 — 6G AI Sweden AB removed as sub-processor."

Change notice: "at least thirty (30) days before any addition or replacement"
with fourteen days to object (DPA §6.1, https://grunden.ai/dpa/). "Sub-processors
in the Customer Content data path are limited to providers processing within the
EU/EEA." (§6.2)

The model's maker is not a sub-processor: "Model weights are obtained read-only
from public repositories and deployed self-hosted ... no model licensor has
access to Customer Content" (Appendix B, https://grunden.ai/dpa/).

### Training

Not used, in every document read.

- "Grunden shall not use Customer Content or any personal data processed under
  this DPA to train, fine-tune or improve any model, and shall impose the same
  restriction throughout its sub-processor chain." (DPA §4.1,
  https://grunden.ai/dpa/)
- "Grunden does not use your personal data, or any content submitted to our
  services, to train, fine-tune or improve AI models."
  (https://grunden.ai/privacy-policy/)
- "Content is not used to train models." (https://core.grunden.ai/privacy §2)

### Other terms that matter for members' names in prompts

- Roles: "in relation to Customer Content, Grunden is the Customer's processor"
  and, where the customer is itself a processor, "Grunden is engaged as
  sub-processor within the meaning of Article 28(4) GDPR" (DPA §1.2, §1.3,
  https://grunden.ai/dpa/). The second is our case: gym operators are the
  controllers.
- "Special categories (Article 9 GDPR) shall not be submitted unless separately
  agreed." (Appendix A, https://grunden.ai/dpa/)
- Breach notice "no later than forty-eight (48) hours" (§8.1).
- No external certification: "The Processor has no such reports today — external
  certifications are seed-round goals, not achieved." (§9,
  https://core.grunden.ai/dpa)
- The `user` field is stored on the usage record: "Send an opaque identifier,
  not personal data." (https://core.grunden.ai/docs/api)
- A signed DPA is by request: "privacy@grunden.ai — GDPR requests and signing
  the DPA" (https://grunden.ai/trust/).

## 2. Chat models and structured output

### Models

`deepseek-v4.1-flash-1017` is the only chat model listed today. The live list
(https://api.grunden.ai/v1/models) returns eight models, one of type `chat`:

```
"id":"deepseek-v4.1-flash-1017","type":"chat","endpoint":"/v1/chat/completions",
"context_window":1048576,"capabilities":["chat","reasoning","tools","vision"],
"supported_parameters":["reasoning_effort","tools"],
"reasoning_levels":["low","high","max"],"default_reasoning_level":"max"
```

The other seven are not chat models: `bge-m3` (embedding),
`bge-reranker-v2-m3` (rerank), `gliner-multi-pii` (pii, `/v1/pii/redact`),
`kb-whisper-large`, `pianissimo-sv`, `pianissimo-da` (speech to text),
`chatterbox` (text to speech). The price list at https://grunden.ai/models/
shows the same single language model.

Other chat model names appear in Grunden's own text but not in the list:

- `glm-5.3-flash`: the OpenAPI changelog for 2026-11-17 says "`glm-5.3-flash`
  går fortfarande att begära med namn" (can still be requested by name)
  (https://api.grunden.ai/openapi.json). It has no entry in `/v1/models` and no
  published price. The terms, the docs-host privacy policy and the AI Act page
  still name "GLM 5.3 Flash (open-weight, MIT license from Z.ai)" as the model
  Grunden deploys (https://core.grunden.ai/terms §2, §6, §11), so those pages
  lag the model switch.
- `glm-5.3`: used in the curl example on https://grunden.ai/developers/. Not in
  `/v1/models`.
- "Gemma 4": mentioned in the reasoning-level text ("Gemma 4: none | high")
  (https://core.grunden.ai/docs/kapaciteter/chat). No model id, not in
  `/v1/models`.

Whether any of these three answers a request today was not tested.

### JSON mode and structured output

No JSON mode and no structured output is documented. The proof of concept's
finding stands.

- The `ChatCompletionRequest` schema in https://api.grunden.ai/openapi.json has
  these properties and no others: `model`, `messages`, `stream`, `tier`,
  `webhook_url`, `temperature`, `max_tokens`, `reasoning_effort`, `top_p`,
  `frequency_penalty`, `presence_penalty`, `user`, `prompt_cache_key`,
  `knowledge_base_id`, `knowledge_base_top_k`, `tools`, `tool_choice`. There is
  no `response_format`. The string `response_format` occurs in the spec only for
  the two audio endpoints, and `json_object` and `json_schema` do not occur.
- The model's `supported_parameters` in `/v1/models` is
  `["reasoning_effort","tools"]`.
- Not stated: whether a `response_format` sent anyway is rejected, ignored or
  honoured.

The documented route to schema-shaped output is tool calling: "`tools` +
`tool_choice` på request, `tool_calls` i assistant-svaret"
(https://grunden.ai/llms.txt). `tool_choice` accepts "'auto' (default när tools
ges), 'none', 'required', eller explicit funktion", and a tool's `parameters` is
"JSON Schema för funktionsparametrar" (https://api.grunden.ai/openapi.json). The
tool schema has no `strict` flag, and nothing says the arguments are guaranteed
to validate against the schema.

Related: `reasoning_effort` omitted means `max` for this model, and "GLM kan
inte stängas av helt: low är golvet" (reasoning cannot be switched off; low is
the floor). Reasoning arrives in a separate `reasoning_content` field and is
billed as output.

## 3. Price and rate limits

### Price

`deepseek-v4.1-flash-1017`, per one million tokens, in EUR:

| | Input | Cached input | Output |
|---|---|---|---|
| Normal tier | €0.50 | €0.10 | €1.50 |
| Async tier (webhook within 12 h) | €0.25 | not stated | €0.75 |

- https://grunden.ai/models/: "Prices are in EUR, excluding VAT. Language models
  are priced per one million input and output tokens." and "Async delivery is
  billed at half these prices."
- https://api.grunden.ai/v1/models: `"input_per_1m_tokens":{"amount":"0.50",
  "currency":"EUR"},"cached_input_per_1m_tokens":{"amount":"0.10",...},
  "output_per_1m_tokens":{"amount":"1.50",...}`
- https://core.grunden.ai/docs/modeller: "0.50 / 0.10 / 1.50 EUR per 1M tokens
  (in/cachad in/ut, normal-tier)"

VAT is contradictory. The models page says the list is "excluding VAT".
`llms-full.txt` says of the same `/v1/models` amounts: "Beloppet är det som dras
från saldot (moms inräknad)" (the amount deducted from the balance, VAT
included). The terms say prices are "including VAT under Swedish rules, or
excluding VAT with reverse charge when an EU VAT number is provided"
(https://core.grunden.ai/terms §4). A Swedish company pays Swedish VAT either
way and deducts it, so the open point is only whether €0.50 is the net or the
gross figure.

Billing is prepaid: "You top up a balance and are charged per token for API
calls." (Terms §4). "Pay per token, in EUR, with no minimum volume and no set-up
fees." (https://grunden.ai/pricing/). Price changes: the terms promise 30 days'
notice only for a higher price per seat; nothing is stated for token prices
except "Prices are locked for the full contract period"
(https://grunden.ai/developers/).

When cached input applies is not explained beyond `prompt_cache_key` routing
calls to the same model instance so they share "dess prefix-cache"
(https://api.grunden.ai/openapi.json). No minimum prefix length or cache
lifetime is given.

### Rate limits

- "429 Too Many Requests — rate limit at api-key level. Default 60 req/min,
  contact us for increases." (https://core.grunden.ai/docs/api)
- Limits are per API key and calendar minute, for both requests and tokens, and
  each response carries `x-ratelimit-limit-requests`,
  `x-ratelimit-limit-tokens`, the matching `remaining` and `reset` headers, and
  `Retry-After` on 429 (https://api.grunden.ai/openapi.json, section
  "Anropsgränser").
- The tokens-per-minute figure is **not published**; it can only be read from
  `x-ratelimit-limit-tokens` on a real response.
- "högst 16 anrop i luften per användare, organisation och app" (at most 16
  concurrent calls) applies to Hydra-token users of a subscription
  (OpenAPI changelog 2026-10-29). Whether a concurrency cap applies to API keys
  is not stated.
- The public `/v1/models` allows "60 anrop per minut och IP-adress"
  (https://core.grunden.ai/llms-full.txt).
- No SLA or latency figure is published for the API. Staging has "inga SLA".

60 requests a minute per key is one staff member typing at a time across the
whole platform; a raise has to be asked for.

## 4. Cost of one request

Arithmetic on the normal-tier list price, taken as net of VAT:

| Request | Input | Output | Cost per request | Per 1,000 |
|---|---|---|---|---|
| 500 in, 100 out (the ticket's figure) | 500 × €0.50/1M = €0.00025 | 100 × €1.50/1M = €0.00015 | **€0.00040** | €0.40 |
| Proof-of-concept size: 200 in, 60 out | €0.00010 | €0.00009 | **€0.00019** | €0.19 |
| Proof-of-concept worst case: 230 in, 300 out | €0.000115 | €0.00045 | **€0.000565** | €0.57 |
| TypeSafe Jev: 2,380 in at $0.042/1M | $0.00009996 | none | **$0.00010** | $0.10 |

How the proof-of-concept request was sized, from
`origin/claude/feature/bcpro-159-intent-box-poc`:

- `buildExtractionMessages()` in `src/domain/intents.ts` sends one system
  message of 565 characters (102 words) and the staff line as the user message.
- The route caps the line at 200 characters (`MAX_TEXT = 200` in
  `src/app/(tenant)/app/intent/extract/route.ts`).
- `askExtractor()` in `src/integrations/intent/extractor.ts` sends
  `temperature: 0`, `max_tokens: 300`, `reasoning_effort: 'low'`.
- Assumption: about four characters per token, so roughly 140 tokens of system
  prompt, up to 50 to 70 for the line, plus message framing: 200 input tokens,
  230 at the cap. Grunden publishes no tokenizer, so this is an estimate, not a
  count. The proof of concept reads `usage.total_tokens`, which would settle it.
- Output: one JSON object with four keys, estimated 40 to 60 tokens including
  the few reasoning tokens at `low` (Grunden's own measurement: "`low` 1
  reasoning-token av 48 completion-tokens"). 300 is the hard ceiling.

So the ticket's 500 in and 100 out overstates the request by about two times;
a real request is closer to €0.0002.

Next to Jev: the two prices are in different currencies and no exchange rate is
applied here. In nominal units Grunden costs about two times Jev per request at
the proof-of-concept size and four times at the ticket's size. Both are small:
one million requests a month is about €190 to €400 at Grunden and about $100 at
Jev.

## What remains unknown

1. Whether prompt text sent with an API key is stored. The site DPA says
   "processed transiently"; the docs-host privacy policy says prompts and
   responses "are stored to provide you with history and for internal
   debugging". Needs a written answer from privacy@grunden.ai.
2. Whether the 30-day operational, security and request logs contain prompt or
   response text.
3. Which DPA applies to an API customer, and so whether AI Iron AB is in the
   data path for prompts.
4. The region options behind "the region defined in your contract".
5. Tokens-per-minute limit, any concurrency limit for API keys, and how far 60
   requests a minute can be raised.
6. Whether `response_format` is rejected, ignored or honoured, and whether tool
   call arguments are validated against the schema. Neither was tested.
7. Whether `glm-5.3-flash`, `glm-5.3` or a Gemma 4 model can be called, and at
   what price.
8. Whether the listed price is net or gross of VAT, and how long a token price
   holds without a contract.
9. The conditions for the €0.10 cached-input price.
10. Real token counts for the proof-of-concept prompt; the figures above are
    character-based estimates.
11. The content of the Trust Center at https://trust.grunden.ai (could not be
    read), including any certifications or penetration-test summary.
12. SLA, uptime and latency commitments for the API: none found.
