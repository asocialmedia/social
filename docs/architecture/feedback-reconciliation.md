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
