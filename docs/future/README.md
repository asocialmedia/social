# Future architecture proposals

Design proposals and reference diagrams for work that is not yet active in serving. For the current live system, see the [architecture guide](../architecture/README.md).

## Recommendation system v2 proposal

Tracked in [#329](https://github.com/asocialmedia/social/issues/329) (alongside [#328](https://github.com/asocialmedia/social/issues/328) and V2 tracker [#310](https://github.com/asocialmedia/social/issues/310)).

| Diagram | What it shows |
| --- | --- |
| [Proposed v2 architecture](recommendation-system-v2-proposed.svg) | Shared CPU-first core (`Q(i)` bridging, `SimClusters`, `bge-small`, `EASE^R`/`iALS`, `LinUCB`, compiled multi-action Rust GBDT + `D2Q` video head, windowed DPP + Steck KL calibration) serving 7 distinct surface heads with an offline `SNIPS`/`DR` proof loop |
| [Diff overlay on current recsys](recommendation-system-v2-overlay.svg) | Same proposal overlaid directly on the current [recommendation-system.svg](../architecture/recommendation-system.svg), keeping unchanged infrastructure framed in green, retired static pieces crossed out in red, and upgrades layered on top |

![Proposed recommendation architecture v2](recommendation-system-v2-proposed.svg)

![Architecture diff overlay comparing current recommendation-system.svg with proposed v2](recommendation-system-v2-overlay.svg)
