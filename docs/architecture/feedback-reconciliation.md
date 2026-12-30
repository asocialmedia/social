# Reconciling queued feed feedback

Run `bun run test --integration --workspace=apps/web` from the repository root. The [reconciliation suite](../../apps/web/src/lib/recommendations/feedback-reconciliation.integration.test.ts) requires disposable services. It creates a reader, a different author and new posts. It calls the application route handlers directly with a test session. No provider account or production fixture is needed.

## What the check measures

Start at the queue boundary. Each client receives eight attributed ASM cards and enqueues one impression and one six-second dwell per card. A 503 prevents the first write. The test reopens the queue at five seconds, lets PostgreSQL commit and drops the response. It reopens again at fifteen seconds, within the fifteen-minute retention window. The `synthetic.feedback` line contains totals only.

| Per client in one run                                  | Web | Mobile |
| ------------------------------------------------------ | --: | -----: |
| Distinct queued impressions                            |   8 |      8 |
| Distinct queued dwells                                 |   8 |      8 |
| Rows after the 503                                     |   0 |      0 |
| Rows after the lost response                           |  16 |     16 |
| Final acknowledged observations                        |  16 |     16 |
| Final rows joined to the expected request and position |  16 |     16 |
| Public count increases from feedback alone             |   0 |      0 |
| Separate concurrent web and native view claims         |  16 |     16 |
| Public count increases after those claims              |   8 |      8 |

The recommendation endpoint acknowledges all sixteen observations twice. Only the last acknowledgement reaches the client. Count each stored post and event type once within that request. Check both public responses against the stored counters separately. The two columns use different generated posts. Neither public increments nor repeated server acknowledgements belong in the impression numerator.

## Terminal and partial receipts

In a separate case each client discards expired work and work bound to a different login. A session that changes after enqueue causes one HTTP 409. All three paths leave zero recommendation rows.

A signed network batch has one ignored impression and two eligible dwells on separate profiles. A wrong-type Redis key interrupts one write. The healthy profile learns immediately. After the key is repaired, only the deferred dwell is retried. The test drops its successful reply. The next attempt must return unchanged and preserve the stored value. Both profiles must then have one signal and PostgreSQL must have zero ASM events. Redis scripts can retain writes made before an error. Recording a deduplication marker before the signal write made a failed attempt look complete on replay. The [Redis script](../../packages/db/src/recommendation/persona/network-persona.ts) now writes the signal and time index before marking it complete. The test checks the stored signals as well as the ordered outcomes.

## Limits

The test uses the production queues and journals with emulated IndexedDB and a memory-backed mobile disk. It recreates queue instances after journal writes settle. It does not kill a device process or test a crash during a write. Simulated elapsed time does not measure service latency.

The 16 of 16 joined impressions across two batches are deterministic fixture results. Even treating all sixteen as independent trials would give a two-sided exact 95% lower bound of only 79.4%. The batches share failure conditions, and the fixture starts after visibility qualification. Production delivery above 99.9%, device visibility, downstream display convergence, reward eligibility and provider-owned counts remain unmeasured by this check.

## Recovery after exposure eviction

In the [event route test](../../apps/web/src/app/api/recommendations/events/route.integration.test.ts), commit an impression and a dwell, discard the response, remove the exposure and last-impression keys, then repeat both observations concurrently. The two original rows keep their ranking context. An unrelated dwell ID and an unknown impression request still use the unattributed fallback. The lookup is batched over unresolved keyed events from the current request, up to 50. It reads only the existing deduplication key, post and event type. There is no reader history scan, retention extension or schema change.

This recovery needs a completed attributed write before the retry. It cannot reconstruct an exposure that disappeared before the first write. Retrying a client event with no request ID still follows the existing fallback policy. A recovered acknowledgement is neither a fresh write attempt nor a newly attributed impression.

## Reconcile rejected network receipts

For a single release, compare the sum of the following counters with `unverifiedEvents` in each `network.feedback` batch. Exclude old batches without the breakdown. The verifier reports a single failure, so a receipt with several problems contributes once.

| Field | First failure reported |
| --- | --- |
| `expiredEvents` | Expiration time passed |
| `tooOldEvents` | Issued time exceeds the maximum age for the purpose |
| `audienceMismatches` | Audience check failed for this session |
| `invalidEvents` | Signature, format, algorithm, other claim or payload validation failed |
| `interruptedVerifications` | Explicit abort or timeout |
| `unknownVerificationErrors` | Other verification failures, including unexpected local errors |

These are subsets of the existing unverified count. Never add them again to the attempt total. A valid signature with an obsolete profile revision belongs to `staleEvents`. The batch reply and retry policy are unchanged. Investigate audience mismatches with synthetic session switches and expired receipts with a controlled clock. Keep rejected payloads, claims, identifiers and error messages out of logs.
