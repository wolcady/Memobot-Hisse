# NWS-005 — Untrusted news boundary

Status: implemented as a deterministic, allowlisted feature projection. No LLM integration or external model call exists in the current news or decision path.

## Existing input handling

The collector accepts source payloads as untrusted input. `normalizeEvent` bounds and normalizes fields, validates source links against configured HTTPS hosts, maps categories to a fixed enum, matches issuers, and derives direction/summary/rationale with exact fact-sentence rules. The source body is processed transiently and is not included in `NewsEvent` or the persisted JSONB payload. The source headline/title is retained as display metadata and remains untrusted; it is rendered by React as a text node. No `dangerouslySetInnerHTML` use was found in `src` or `server`.

## Added model boundary

`server/news/model-boundary.ts` defines the only model-facing projection: fixed version/source/category/direction/horizon/importance/confidence/quality/revision enums and validated issuer symbols. It omits the body, title, original/subcategory prose, generated summary/rationale text, URL, unmatched claims and company names. Unexpected enum values reject the projection. No runtime caller or model API is added; this is a ready boundary for a separately approved future model path, not a claim that prompt injection can be fully detected or that an LLM has been sandboxed.

Two synthetic tests inject instruction-like text into the title, source category and body; the body is absent from the normalized event and the projection contains none of the attack string, URL or company name. Tests also check exact output keys and rejection of an invalid enum.

OWASP's prompt-injection guidance emphasizes separating untrusted data from instruction channels and minimizing tools/actions available to an LLM. This implementation keeps the present news path deterministic and strips free text before any future model-facing feature interface. See [OWASP LLM Prompt Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html).

## Limits and resource impact

No raw disclosure body is persisted or sent to public GitHub/Notion. A source headline is retained in the local normalized event for display; it must continue to be treated as untrusted text. The feature projection does not prevent misleading source claims, parser false positives, or compromise of the upstream account/provider. No provider change, data/model training, public upload, new dependency, runtime activation or order effect. Small synchronous enum projection; CPU-only, with target-PC measurements still UNKNOWN.
