# media-log module

Tracks games: what is owned, played, finished or dropped, on which platform, and what it cost.

| Installed file | From |
|---|---|
| `.lares/modules/media-log/module.yaml`, `README.md` | this package (framework, tracked in `upstream.lock`) |
| `.lares/schemas/datasets/media-log.games.resource.json` | `schemas/datasets/games.resource.json` |
| `.lares/schemas/datasets/media-log.platforms.resource.json` | `schemas/datasets/platforms.resource.json` |
| `areas/media-log/AGENTS.md` | `AGENTS.md` (upstream file, merged on upgrade) |
| `areas/media-log/status.md`, `data/*.csv` | `scaffold/` (created only when missing; then the user's) |

Datasets:

- `media-log.games`: one row per game. `platform` references `media-log.platforms`. Prices are exact decimals in euros; dates are absolute.
- `media-log.platforms`: the platforms games are played on.
