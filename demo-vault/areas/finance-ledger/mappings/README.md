# Import mappings

One file per bank export format: `<bank>.mapping.yaml`. `lares import <bank> <file in sources/>` reads it. A mapping is data, never code; the format is in `spec/finance-ledger.md` (Imports) in the Lares repository, and `.lares/modules/finance-ledger/importers/demo-bank.mapping.yaml` is an example for an invented bank.
