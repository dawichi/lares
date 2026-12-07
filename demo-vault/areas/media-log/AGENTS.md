# media-log area

Games Robin owns or plays. Data lives in `data/` as CSV and follows `.lares/schemas/datasets/`.

- `data/games.csv`: one row per game. `platform` must exist in `data/platforms.csv`.
- Record `started` and `finished` as absolute dates; leave them empty when unknown.
- Purchase prices come from the bank ledger when available; until then the source is Robin.
