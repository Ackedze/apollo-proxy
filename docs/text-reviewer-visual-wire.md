# Local Reviewer visual contract

Only Text Reviewer 065642a18869c3cde74f75c60199060d8428bb7b; 0.6.0 is an Apollo local packaging label. Existing v1/v2/v3 and text-reviewer-original remain unchanged. New signed package id `text-reviewer-visual`, executor `apollo.text-reviewer`, compatibility `reviewer-visual-v1`.

## Status and request

Same `GET /skills/text-reviewer/status`; additive `originals[]` entry has schemaVersion `apollo.text-reviewer.v4`, packageId, skillVersion, originalRevision, collectorSha256, rendererSha256, visualInputSha256, checkerSha256. Existing entries and top-level legacy version retain their meaning. Never select by top-level version.

Same `POST /skills/text-reviewer/runs`, `X-Apollo-Text-Reviewer-Key` (64 hex). Request exact fields: `schemaVersion`, `originalRevision`, `collectorSha256`, `capture`, `images`, `sectionImage`, `uxWriterStatus`. If status advertises `reviewerBody: application/vnd.apollo.text-reviewer.v4+json`, use that content type. The reviewer parser admits the full payload up to the Node JSON representation boundary, independently of the common API JSON parser. The ordinary JSON route remains available for existing clients.

`capture` comes from the original collect_review.js. For blank section and screen names, Apollo supplies display labels in the snapshot while retaining the original node IDs and order. Capture section first and then screens in collector order at the resolution returned by Figma. `sectionImage={sectionId,status,image,reason}`; `images=[{screenId,status,image,reason}]` exactly one per screen. status available/partial/unavailable; image PNG data URI or null only for unavailable, reason string/null. The PNG header, source pins, ownership, freshness and receipt IDs remain checked. Figma export failures yield an explicit unavailable receipt. The original visual helper and renderer determine the resulting coverage.

Existing readonly bridge opt-in `X-Apollo-Editorial-Native-Read: apollo.editorial-native-read.v1`. Same run GET/poll and scoped POST ack support original `reviewer-texts` TEXT_IDS. The advertised reviewer content type also applies to the ack. Apollo binds requested texts to a capture-time fingerprint per screen, independently of the optional UX Writer evidence. Same `/runs/:id/cancel`, per-run ownership and cancellation.

## Result

202/run polling envelope unchanged, schemaVersion v4, local skillVersion/revision. Terminal result:

- stopped: `{status:'stopped',questions:[...],review:null,csv:null,captureEvidence}` (missing/ambiguous passport or absent screens, before provider).
- reviewed: `{status:'reviewed',review,renderInput,csv,captureEvidence,editorDecision:{status:'pending'}}`.

`review` is canonical REVIEW after **original** `decideAndReconcile` then `validateReview`, and original `reviewCsv`. It includes original `visualEvidence`, `reasonDetails`, `practicalDecision`, `state.items`, requirements evidenceState/importance/gap/nextStep, confirmedFacts, previousComparisons. `screenInventoryIds` is absent: the selection is not an authoritative full inventory. Recommendations outside the current selection remain unviewed/open; they are not inferred deleted. Do not project this into old v2 gates. Do not recompute editorial route/readiness/previous counters in Apollo.

`renderInput` is the canonical pre-reconciliation REVIEW with prior state, already normalized proposed replacements. Native must validate/reconcile a clone using the same admitted renderer functions, compare its result/CSV with `review`/`csv`, and call original Figma renderer with **renderInput**, not already reconciled review. This prevents double reconciliation. Repeated saves use the same renderInput. Technical namespaced run metadata may be stored alongside original state.items; preserve original previous IDs/evidence. Future run number uses saved v4/v3 metadata or prior item lastRun, never a model-created counter.

## Provider-side projection (internal, not Apollo DTO)

Original visual_review_input.js prepares analysisQueue; section image block first, then each screen in original queue order. Each item retains screenId/name/position + common section/passport/flow context and full ordered screen list. Actual PNG blocks go through provider image attachments, not prompt URL text. A single request can carry the ordered queue; no imposed screen batch limit.

Model supplies evidence draft: textOnlyReadiness, requirements, screens[{id,recs}], flowRecs, confirmedFacts, previousComparisons, coverageLimitations, visualOutcomes[{screenId,viewed,readable,textReviewed}], replacementRoles[{kind:'screen'|'flow',screenId,index,role}]. The capture determines screen IDs, names and order. The adapter uses only unambiguous observations for captured IDs and checks image claims against the corresponding screenshot receipts. A screen omitted from the draft stays in the report as not checked. A duplicated screen row leaves that screen unverified. Replacement roles are optional hints: an unmatched hint is ignored and a missing or conflicting hint leaves the role unknown for the original checker. All bound text variants enter the original checker. The model supplies evidence; the original renderer assigns verdict, reasonDetails, counters and state. Per-run native model envelope action review/request_texts with draft/null and textIds[] is internal.

Original applyVisualOutcomes binds actual image availability. check.py normalizes only proposed text variants using supplied roles; fixed_text and glossary write are applied, findings are not appended to REVIEW. Original renderer owns route, practical decision, IDs and previous comparison counters. No original files are edited.

### Original validator parity

| REVIEW fields | Where the contract is enforced |
| --- | --- |
| Screen and flow recommendations | The provider schema expresses the original `action` / `how` / `variant` combinations, signals, and evidence fields. `original` is nullable. `variant` is required for a text edit and is empty or null for the other actions. |
| Passport requirements | The provider schema correlates `status` with `evidenceState`, and requires `gap` and `nextStep` for an incomplete important requirement. `importance`, `screenId`, and `screenIds` are nullable. When present, a plural `screenIds` list reaches the original renderer intact. |
| Confirmed facts and previous comparisons | The provider schema keeps the original fact types and allows null comparison evidence. Missing or null `flowRecs`, `confirmedFacts`, and `previousComparisons` become empty arrays for transport. The original reconciles comparisons against the saved state. The run checks that a comparison refers to a saved observation and that claims about what was seen refer to a captured screen. |
| Screen status, image evidence and coverage | The provider schema pairs readable with viewed. The original visual helper derives screen statuses from the findings and the acknowledged visual evidence. The capture supplies names, order, and screenshot availability. The original validator checks coverage counts and label against the resulting statuses. |
| Metadata, route and history | The run supplies flow name, date, run number and prior state. The original renderer derives verdict, reasons, practical decision, history comparison and counters, validates the full REVIEW, and renders the CSV. |

The provider schema represents a draft with explicit nullable fields. Capture-bound IDs and derived fields are checked after projection. If a provider's structured-output mode lacks string patterns, the original validator still checks required text. The regression suite compares provider field combinations to the pinned original and checks that every original validation branch has a specific diagnostic code.

If a reply or a checker result violates `action`, `how` and `variant` together, a run can request one scoped correction from the same provider for those recommendations. Only the corresponding fields may be replaced. Corrected text runs through the original checker and the completed report still goes through the original renderer. The provider step records `TEXT_REVIEWER_VARIANT_REPAIR`.

Downloaded diagnostics contain codes, counts and provenance. For admission failures the transport records the selected wire, HTTP status and allowlisted `INPUT_*` reason. After admission the trace reports the visual or original validation check. Additional view.editorialCheck counts actual primary replacement checks, with cancellation preserved. executionEvidence lists only admitted script file and SHA.
