# Testing scripts

Run these commands from the repository root. Workspace scripts and the pre-push hook use the three entry points below.

| Entry point | Purpose |
| --- | --- |
| [run-tests.ts](run-tests.ts) | Run unit or integration tests with `bun scripts/testing/run-tests.ts --unit` or `--integration`. Integration runs provision disposable services. |
| [run-affected-tests.ts](run-affected-tests.ts) | Select unit tests for changed paths, for example `bun scripts/testing/run-affected-tests.ts apps/web/src/lib/world/feed.ts`. |
| [run-coverage-suite.ts](run-coverage-suite.ts) | Collect and merge coverage with `bun run test:coverage unit`, `integration` or `all`. |

## Find a check

| Folder | Contents |
| --- | --- |
| [community](community/) | Community and chat acceptance tests, seed data and login latency |
| [containers](containers/) | Disposable service setup, database role checks and Redis access rules |
| [feeds](feeds/) | Live feed audits, observation audiences and network load tests |
| [operations](operations/) | Deployment artifacts, migration images, media verification, recovery and ranking drills |
| [replay](replay/) | Offline recommendation replay, benchmarks, blind judgments and the assignment integration test |
| [runner](runner/) | Test discovery, affected workspaces, coverage and runner tests |
| [security](security/) | Encrypted delivery, Android bindings, browser verification, private networking and mutual TLS |
| [site](site/) | Site and SEO audits, route inventory, route measurements and Web startup budgets |

Keep new checks and their tests together in the matching folder. The runner discovers nested tests recursively. Name tests that require disposable services `*.integration.test.ts`.

For offline examples, see the [recommendation replay guide](../../docs/architecture/recommendation-replay.md). For service prerequisites, see the [feed checks](../../docs/architecture/feed-and-upload-checks.md) and [security checks](../../services/security/README.md).
