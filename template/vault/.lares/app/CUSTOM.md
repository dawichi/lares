# Custom features

Local changes to framework code (`.lares/app/`, `.lares/hooks/`, `.lares/bin/`, `.lares/adapters/`), one section per feature. Name every changed or added file as a backtick-quoted path starting with `.lares/`. `lares doctor` then reports it as a declared customization instead of an error, and `/reset-app` can offer to keep it.
