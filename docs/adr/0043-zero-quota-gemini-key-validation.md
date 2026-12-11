# 0043. Zero-Quota Gemini API Key Connection Check

Date: 2026-12-11

## Status

Accepted (Extends [ADR 0001](./0001-fallback-api-keys.md))

## Context

Previously, `SystemRepository.validate_gemini_keys` tested keys in Settings by sending `client.models.generate_content(model=active_model, contents="Say 'OK'")`. Even a minimal prompt triggers model inference, consumes scarce daily free-tier generation quota (especially strict on **Gemini 4 Hydrogen**), and incurs multi-second reasoning latency per key.

Creators expect **API Key Connection Check** to confirm whether a key authenticates and can access the chosen **Hook Discovery Model** without wasting generation quota before running real transcript analysis.

## Considered Options

1. **Model-Scoped Metadata Lookup (`client.models.get`) vs. `models.list()` vs. Inference Probe (`generate_content`)**:
   - Keeping `generate_content` (or adding a secondary "Live Probe" button) still burns generation quota and clutters Settings; Hook Discovery already surfaces `429` quota exhaustion and transient `503` overload via runtime key rotation and the **Pipeline Error Card**.
   - Calling `models.list()` verifies key auth without quota cost, but does not confirm whether the specific selected **Hook Discovery Model** is available (`404`) for that key or region.
   - Calling `client.models.get(model=active_model)` verifies API key authentication, network reachability, and model availability for the selected tier with zero tokens and zero generation quota consumed.
2. **Metadata Capability Validation (`supported_actions`) vs. HTTP Status Only**:
   - Inspecting `model_info.supported_actions` rejects empty (`None`) responses and models whose non-empty `supported_actions` list omits `"generateContent"`, while staying tolerant when `supported_actions` is omitted or empty.
3. **Selective Degradation Clearing (`permanent_only=True`) vs. Blanket Clear**:
   - Clearing all cached degradation on a passing `models.get` would wipe active 5-minute `429` quota cooldowns (`permanent: False`) even though metadata lookups do not test generation quota. Extending `GeminiGenAIClient.clear_degradation` with `permanent_only: bool = False` restores keys recovered from permanent auth failures (`permanent: True`) while keeping temporary quota cooldowns intact.

## Decision

1. Replace `client.models.generate_content` in `SystemRepository.validate_gemini_keys` with `client.models.get(model=active_model)`.
2. Validate metadata in `check_model_metadata_error`: fail keys as `invalid` (`origin="provider"`, `code="model_unavailable"`) when `model_info` is `None` or when `supported_actions` is non-empty and lacks `"generateContent"`.
3. Update `GeminiGenAIClient.clear_degradation(cls, key, *, permanent_only=False)` and invoke it with `permanent_only=True` after passing `models.get` validation.
4. In Settings (`HomeSettings.vue`), keep per-row status pills concise as `Valid`, clarify in the success banner that authentication and access for the tested **Hook Discovery Model** passed without using generation quota (and that daily rate limits are checked during Hook Discovery), reset tested key statuses and banner on successful model switches, and ignore stale in-flight validation responses using `keyTestSeq`.

## Consequences

### Positive
- Zero generation tokens, billing, or daily rate-limit quota spent when testing API keys in Settings.
- Faster connection feedback (~150–400 ms metadata round-trip) regardless of reasoning model latency.
- Preserves active multi-key failover quota cooldowns across manual connection checks and prevents stale validation badges after switching **Hook Discovery Model**.

### Negative / Trade-offs
- Exhausted daily generation quota (`429`), unlinked-billing `limit: 0` restrictions, and live inference overload (`503`) are enforced by Google only on `generateContent` and are therefore surfaced during Hook Discovery runtime rather than during the Settings connection check.
