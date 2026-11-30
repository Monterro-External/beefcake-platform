# TypeSafe (Jev): where staff-typed text is processed and kept (BCPLA-60)

Question: for TypeSafe's decision model Jev (`api.typesafe.ai`), where is
request data processed, how long is it kept, who are the sub-processors, what
does "zero data retention" cover and who can get it, is request data used for
training, and where are rate limits documented and what are they?

Why it matters: staff-typed text containing members' names would be sent to
this vendor from tenants in SE, NO, FI and DK.

## Method

- Read on 2026-11-30. Vendor first-party pages only; no secondary sources.
- Pages were fetched as raw HTML/Markdown and quoted from the page text. Two
  pages render client-side and were read in a browser: the Trust Center
  (`trust.typesafe.ai`, hosted on Vanta) and the collapsed FAQ answers on
  `typesafe.ai/enterprise`.
- "Help centre" below is `help.typesafe.ai` (TypeSafe's own support site,
  hosted on Pylon). Its articles carry relative dates ("Last updated 27 days
  ago"), so they date from roughly late October to mid November 2026.
- Legal weight differs. The DPA and the Master Customer Agreement (MCA) are
  contract terms. The privacy policy is a published policy. Help-centre
  articles, the enterprise page and the developer docs are vendor statements,
  not contract terms. Where they disagree, both are quoted.

## Short answer

| Sub-question | Answer | Strength |
|---|---|---|
| Processing location | United States only; no regional endpoints | Stated in privacy policy, help centre, enterprise FAQ, sub-processor list. Not in the DPA |
| Retention | No fixed period published for standard usage | DPA, MCA, privacy policy and help centre all agree there is no number |
| Sub-processors | AWS, Modal, Nebius, CoreWeave, Cloudflare, Stripe, Microsoft Azure, Google Cloud Platform | Trust Center list, referenced by DPA §3.1 |
| Zero data retention (ZDR) | Request content deleted once the response is returned; on request via support form | Help centre only. Not in the DPA or MCA. Eligibility is stated inconsistently |
| Training | Not trained on inputs or outputs | Privacy policy and MCA §4.1 (the MCA allows it with customer consent) |
| Rate limits | Default 100k tokens/s and 80 requests/s per organisation | One help-centre article. Docs give no numbers and point to the console |

## 1. Where request data is processed

United States. Four first-party statements, none of them in the DPA:

- Help centre: "Requests sent to the TypeSafe API are processed in the United
  States. Regional endpoints aren't currently available."
  <https://help.typesafe.ai/articles/6650083203-where-is-my-data-processed>
- Help centre: "Processing currently happens in the United States."
  <https://help.typesafe.ai/articles/5974925716-how-is-submitted-data-used-or-retained>
- Enterprise page FAQ, "Where is our data processed?": "All data is currently
  processed in the US." <https://typesafe.ai/enterprise>
- Privacy policy, "International Visitors": "The Services are hosted in the
  United States (“U.S.”). If you choose to use the Services from the EEA, the
  UK or other regions of the world with laws governing data collection and use
  that may differ from U.S. law, then please note that you are transferring
  your personal data outside of those regions to the U.S. for storage and
  processing." <https://typesafe.ai/legal/privacy-policy>

No self-hosting: enterprise page FAQ, "Can we run Jev in our own VPC or
on-premises?": "No. Jev is currently available only through our hosted API."
<https://typesafe.ai/enterprise>

Not on a hyperscaler marketplace: "Not currently, but we hope to be soon. We
don't have a confirmed date yet." (Amazon Bedrock, Google Vertex AI, Azure
Foundry.)
<https://help.typesafe.ai/articles/2088283656-is-jev-available-on-amazon-bedrock-google-vertex-ai-or-azure-foundry>

The DPA names no location. It covers the transfer mechanism instead
(<https://typesafe.ai/legal/data-processing>, "Last updated Apr 24, 2026"):

- §6.1: "Customer authorizes Typesafe to conduct transfers of Customer
  Personal Data to countries deemed to have an adequate level of data
  protection by the European Commission or the applicable competent regulatory
  authority on the basis of adequate safeguards in accordance with Data
  Protection Law or pursuant to (a) the contractual clauses annexed to the
  European Commission’s Implementing Decision 2021/914 [...] (“EU SCCs”) or
  (b) the International Data Transfer Addendum [...] (“UK Addendum”)."
- §6.2: "For transfers of Customer Personal Data from the European Union,
  Typesafe and Customer conclude Module 2 (controller-to-processor) of the EU
  SCCs and, if Customer is a processor on behalf of a third-party controller,
  Module 3 (Processor-to-Subprocessor) of the EU SCCs". Governing law Ireland,
  courts of Dublin.
- Roles, §1.1: "Customer is the “controller” [...] and Typesafe is the
  “processor”".
- Schedule I §4, sensitive data transferred: "N/A".

Module 3 is the relevant one for this platform, since the gym operators are
the controllers and the platform would be a processor.

## 2. How long request data is kept

No fixed period is published anywhere.

- Help centre: "We don't publish a fixed retention period for standard usage.
  Data is kept only as long as reasonably necessary to provide the services,
  and deletion is available on request."
  <https://help.typesafe.ai/articles/5974925716-how-is-submitted-data-used-or-retained>
- DPA Schedule I §8: "Customer Personal Data will be retained for as long as
  necessary taking into account the purpose of the Processing, and in
  compliance with applicable laws, including laws on the statute of
  limitations and Data Protection Law."
  <https://typesafe.ai/legal/data-processing>
- Privacy policy, "Retention": "We retain personal data about you for as long
  as reasonably necessary to provide you with the Services, or otherwise in
  support of our business or commercial purposes."
  <https://typesafe.ai/legal/privacy-policy>
- MCA §10.3: "TypeSafe will be under no obligation to store or retain Customer
  Data and may delete Customer Data at any time in its sole discretion.
  Customer Confidential Information may be retained in TypeSafe’s standard
  backups notwithstanding any obligation to delete the applicable Confidential
  Information". <https://typesafe.ai/legal/mca> ("Last updated Sep 23, 2026")
- MCA §4.1 grants a licence to process Customer Data "(c) in perpetuity, any
  Customer Data (i) to derive and generate Telemetry, (ii) to monitor for
  fraud and abuse of the Services, and (iii) as necessary to comply with
  applicable Laws." So the contract sets no upper bound.

Deletion is all-or-nothing: "We can't delete individual requests or data from
specific dates. What we can do is apply zero data retention (ZDR)
retroactively to your organization."
<https://help.typesafe.ai/articles/7169691662-how-do-i-delete-my-data>

Telemetry is kept separately and without restriction. MCA §4.3: "“Telemetry”
means information generated in connection with the Services, such as technical
logs, hashes, summary statistics and classifications, metrics, and learnings
related to Customer’s use of the Services. TypeSafe may Process Telemetry
without restriction, including to improve the Services or TypeSafe’s other
products and services." The help centre adds: "Telemetry doesn't include the
content of your inputs or outputs."
(<https://help.typesafe.ai/articles/5974925716-how-is-submitted-data-used-or-retained>);
that sentence is not in the MCA.

## 3. Sub-processors

The DPA points to the Trust Center list. §3.1: "Customer provides general
authorization for Typesafe to engage the following subprocessors as described
in https://trust.typesafe.ai/subprocessors". §3.2: "Typesafe will provide
Customer reasonable advance notice prior to appointing any new Subprocessor
[...] Customer may object to the appointment of such new Subprocessor within
15 days of the date of such notice on reasonable privacy or security grounds".
<https://typesafe.ai/legal/data-processing>

The list as shown on <https://trust.typesafe.ai/subprocessors> on 2026-11-30
(8 entries; text quoted from the page):

| Sub-processor | Category | Location | Description on the page |
|---|---|---|---|
| Amazon Web Services | Cloud provider | USA | "Customer information for live requests is stored and processed on databases, caches and compute nodes within AWS" |
| Modal | AI Infrastructure | USA | "Customer AI prompts are processed, but not stored, on compute nodes managed by Modal" |
| Nebius | AI Infrastructure | USA | "Customer AI prompts are processed, but not stored, on compute nodes managed by Nebius" |
| CoreWeave | AI Infrastructure | USA | "Customer AI prompts are processed, but not stored, on compute nodes managed by CoreWeave" |
| Cloudflare | Cloud monitoring | Worldwide | none given |
| Stripe | Finance and payments | USA | "Payments & Billing information" |
| Microsoft Azure | Cloud provider | Worldwide | none given |
| Google Cloud Platform | Cloud provider | Worldwide | none given |

- The Trust Center's updates feed shows "Nebius and CoreWeave", "Added
  subprocessors", published Sat, Oct 3, 2026. <https://trust.typesafe.ai/>
- Prompts therefore reach four compute vendors (AWS, Modal, Nebius,
  CoreWeave); only AWS is described as storing them.
- Three entries are "Worldwide" with no description of what they process. That
  sits beside the "processed in the United States" statements in section 1
  without explanation.
- The privacy policy also names Google Analytics ("We use analytics services
  such as Google Analytics"), which concerns website visitors, not API
  requests. <https://typesafe.ai/legal/privacy-policy>

## 4. Zero data retention: what it covers and who can get it

What it covers, in the vendor's words (help centre only):

- "If you want request content deleted as soon as a response is returned, turn
  on zero data retention."
  <https://help.typesafe.ai/articles/5974925716-how-is-submitted-data-used-or-retained>
- "With ZDR, TypeSafe doesn't retain any input or output data."
  <https://help.typesafe.ai/articles/5089157237-do-you-sign-baas-or-support-hipaa>
- It can be applied retroactively to an organisation's existing data (quote in
  section 2).
- It is set per organisation and visible once enabled: "Once enabled, you can
  see it under Settings → Organization in the console."
  <https://help.typesafe.ai/articles/9520184411-do-you-offer-zdr>

How to get it: "Zero Data Retention (ZDR) is available by request. Submit a
support request, choose Privacy & data (ZDR, data deletion), then Enable zero
data retention (ZDR), and include your organization ID. We'll turn it on and
confirm by email." (same article; form at
<https://support.typesafe.ai/forms/support-request>)

Who can get it is stated three different ways:

| Source | Wording |
|---|---|
| Help centre, data use article | "It's free for every organization." |
| Help centre, training article | "Zero Data Retention (ZDR) is available to all organizations." <https://help.typesafe.ai/articles/5940251166-does-typesafe-train-on-my-data> |
| Developer docs | "We also offer zero data retention (ZDR) for enterprise customers." <https://docs.typesafe.ai/legal.md> |
| Enterprise page, card | "Zero data retention is available for enterprise customers. Ask about the setup for your account." <https://typesafe.ai/enterprise> |
| Enterprise page, FAQ | "Yes. Zero data retention is available to companies on request. Contact sales@typesafe.ai to enable it." <https://typesafe.ai/enterprise> |

The help-centre articles are the most recently dated of these, but none is a
contract term. ZDR is not mentioned in the DPA, the MCA or the privacy policy,
so there is no published contractual definition of it.

## 5. Is request data used for training

No, per policy and contract, with one contractual qualifier.

- Privacy policy: "We (1) will not train or fine tune any artificial
  intelligence or machine learning models on Input, and (2) will not disclose
  any Input to a third party other than our service providers."
  <https://typesafe.ai/legal/privacy-policy> ("Last updated Nov 19, 2025")
- MCA §4.1: "The foregoing license does not grant TypeSafe the right to, and
  TypeSafe will not, include Customer Data in a dataset used to train (i.e.,
  to modify the model weights of) any artificial intelligence or machine
  learning models without Customer’s prior consent."
  <https://typesafe.ai/legal/mca>. "Customer Data" is Input plus Output.
- Help centre: "Jev is not trained on customer inputs or outputs. There's
  nothing to opt out of."
  <https://help.typesafe.ai/articles/5974925716-how-is-submitted-data-used-or-retained>
- Developer docs: "Jev is not trained on customer requests or responses." and
  "Jev is not fine-tuned or LoRA-adapted with customer data."
  <https://docs.typesafe.ai/models.md>

Qualifiers: the MCA wording permits training with the customer's prior
consent, and telemetry derived from customer data may be used "to improve the
Services" (MCA §4.3, quoted in section 2). The DPA does not mention training;
its limit is §2.2(b): TypeSafe will not "retain, use, or disclose Customer
Personal Data for any purpose other than in accordance with the Documented
Instructions".

## 6. Rate limits: where documented and what they are

Numbers appear in exactly one place, a help-centre article:

- "Default limits are 100k tokens per second (TPS) and 80 requests per second
  (RPS) per organization. Higher limits are available with a small credit
  prepayment, contingent upon capacity."
  <https://help.typesafe.ai/articles/7646730650-do-you-offer-higher-rate-limits>
- Units: "Tokens per second (TPS): input tokens processed per second.
  Requests per second (RPS): API requests per second."
  <https://help.typesafe.ai/articles/8221043485-what-are-the-rate-limits-and-can-i-get-higher-ones>

The developer docs give no numbers:

- "Rate limits are set per organization. Your organization's current limits
  are in the developer console." and "Limits are measured in tokens per second
  and requests per second. A request over either limit returns `429 Too Many
  Requests`." Also: "Higher limits are available on custom and enterprise
  plans." <https://docs.typesafe.ai/models.md>
- `429` and `529 Overloaded` handling, with the SDKs retrying by default:
  <https://docs.typesafe.ai/api/errors.md>. The same page gives the request
  body limit: "At most 32 MiB."
- The System One API reference documents no rate-limit headers.
  <https://docs.typesafe.ai/api/system-one.md>

The two sources point at each other: the help article says "Current values are
listed on the Models page", while the Models page lists none and sends the
reader to <https://console.typesafe.ai/rate-limits>, which needs a login
(HTTP 403 without one). The contract leaves limits to the order form: MCA §2.1
"usage limits set forth in the Order (“Usage Limits”)".

Increase requests: <https://support.typesafe.ai/forms/rate-limit-increase-request>
(Org ID, traffic shape, desired RPS and TPS).

## Other facts found on the way

- Entity: "TypeSafe AI, Inc., 255 California St, Suite 1300, San Francisco, CA
  94117" (MCA §15.4). A US company; no EU establishment or EU representative
  is named in the DPA or privacy policy.
- Security: "TypeSafe maintains SOC 2 Type II." The report is on request via
  the Trust Center; "Some documents may require verification or an NDA."
  <https://help.typesafe.ai/articles/8595205272-can-typesafe-provide-security-documents-or-complete-our-vendor-assessment>
- Incident notice: DPA §5.2, "without undue delay and in any case within 72
  hours". Audit: DPA §5.3, at most once every 12 months, at the customer's
  cost.
- Competent EEA supervisory authority in the SCCs: Ireland (DPA Schedule I
  §10).
- MCA §4.4 links the DPA at `https://typesafe.ai/data-processing`, which
  serves the same document as `/legal/data-processing`.

## Not stated anywhere, or not reachable

- **A retention period for standard (non-ZDR) usage.** The vendor says it does
  not publish one.
- **A contractual definition of ZDR.** Only help-centre wording exists. Not
  stated: whether telemetry, abuse-monitoring records or backups still hold
  anything derived from a ZDR request, and whether the "processed, but not
  stored" compute vendors behave differently under ZDR.
- **Whether ZDR needs an enterprise plan.** Sources conflict (section 4).
- **An EU or other regional processing option.** The vendor says regional
  endpoints are not available; no roadmap date is given.
- **Which AWS region(s)**, and what Cloudflare, Microsoft Azure and Google
  Cloud Platform process, given their "Worldwide" location and empty
  descriptions.
- **The Security Measures** that form Annex II of the SCCs: the DPA refers to
  the Trust Center, which lists control names only. The SOC 2 Type II report
  is gated behind an access request and was not read.
- **Reliance on the EU-US Data Privacy Framework**: not mentioned in the DPA
  or the privacy policy; only SCCs are.
- **An organisation's actual rate limits**: `console.typesafe.ai/rate-limits`
  returned HTTP 403 without a login. The 100k TPS / 80 RPS defaults rest on a
  single help-centre article.
- **Any rate-limit response headers** beyond `retry-after`.
- The support forms on `support.typesafe.ai` were not opened.
- The Terms of Use (<https://typesafe.ai/legal/terms>) cover the website only
  and say nothing on customer data; the Acceptable Use Policy was not read.

## Sources

All read 2026-11-30.

- DPA: <https://typesafe.ai/legal/data-processing> (Last updated Apr 24, 2026)
- MCA: <https://typesafe.ai/legal/mca> (Last updated Sep 23, 2026)
- Privacy policy: <https://typesafe.ai/legal/privacy-policy> (Last updated Nov 19, 2025)
- Trust Center: <https://trust.typesafe.ai/>, <https://trust.typesafe.ai/subprocessors>
- Enterprise page: <https://typesafe.ai/enterprise>
- Help centre, security and privacy: <https://help.typesafe.ai/collections/6278089485-trust_privacy_legal_and_security>
- Help centre, enterprise and rate limits: <https://help.typesafe.ai/collections/7020047001-terms_and_rate_limits>
- Developer docs: <https://docs.typesafe.ai/models.md>, <https://docs.typesafe.ai/legal.md>,
  <https://docs.typesafe.ai/api/errors.md>, <https://docs.typesafe.ai/api/system-one.md>
