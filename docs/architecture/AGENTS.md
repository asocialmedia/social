# Keeping architecture documentation current

Compare the implementation with the affected diagrams before finishing a code or configuration change. Update every flow whose behavior changed, including fallback paths and trust boundaries. Internal refactors that leave the documented behavior intact need no diagram edits.

| When this changes | Review and update |
| --- | --- |
| Service responsibilities, storage, queues or notifications | `overview.svg` |
| Connections between services, worker roles or failover | `cloud-topology.svg` and `overview.svg` |
| Ingestion, hydration, media checks, visibility or timeline assembly | `feed-delivery.svg` |
| Mastodon sources, interactions, eligibility or reconciliation | `mastodon.md` and the affected feed and ranking diagrams |
| Candidate pools, scoring, worker selection or ranking fallback | `recommendation-system.svg` and the ranking steps in `feed-delivery.svg` |
| Ordinary message encryption, recovery, history or indexing | `encrypted-messages.svg` and the history section of `private-delivery.md` |
| Device enrollment, consent, relay, directory or erasure | `private-delivery.svg` and `private-delivery.md` |

## Editing and verification

1. Edit `overview.svg` and `cloud-topology.svg` directly. Describe services by role. Keep host identifiers, addresses, ports, credentials and production diagnostics out of the docs.
2. For the other four diagrams, edit `source/render.mjs` or `source/icons.json`. From the repository root, run `bun docs/architecture/source/render.mjs`. Include the changed SVG and Excalidraw outputs with their source changes. Direct edits to generated files will be overwritten.
3. Update `README.md` when a diagram's scope, name or links change. Check the rendered diagrams for readable labels and correct arrow directions.
4. Run `bun docs/architecture/source/render.mjs --check` from the repository root. This verifies generated files only. Compare the two standalone diagrams and prose with the implementation separately.
