# media-log area

Games the user owns or plays. Data lives in `data/` as CSV and follows `.lares/schemas/datasets/media-log.*`.

- `data/games.csv`: one row per game. `platform` must exist in `data/platforms.csv`.
- Record `started` and `finished` as absolute dates; leave them empty when unknown.
- Every row has a `source`: where the fact came from (a receipt, a store page, the user).
