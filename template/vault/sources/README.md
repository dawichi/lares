# Sources

Immutable raw material (exports, receipts, letters), one folder per area. New material goes into `_drop/`. To file it, the agent picks a final path in an area folder that doesn't exist yet and runs `lares file sources/_drop/<name> sources/<area>/<kind>/<name>`. The file is never changed or replaced afterwards, and the agent updates the notes that linked to its place in `_drop/`.
