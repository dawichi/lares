# ADR 0006: React + Vite frontend (exception: no profile yet)

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
Every user's agent copies and customizes the dashboard source. The deciding factor is how reliably arbitrary AI agents can modify the frontend. Vega-Lite integration matters for declarative views. The adopted engineering standards (v0.6.0) offer an Angular profile but no React profile.

## Decision
The dashboard UI uses **React with Vite**, strict TypeScript, Tailwind CSS and Lucide. Until a React profile exists upstream, this is recorded as a **visible exception** in `project-standards.yml`. Compensating controls equivalent to the Angular profile apply: compiler strictness (TS-001/009/010 plus `exactOptionalPropertyTypes`), Biome lint with React hooks rules, feature-oriented folders, business rules in `core` (not components), explicit async UI states, boundary validation, and managed effect lifecycles.

## Consequences
- Agents customize the UI with the stack they know best, consistent with the copy-the-source model.
- Follow-up: propose a `react-application` profile to engineering-standards.

## Alternatives considered
- **Angular:** has a standards profile and strict defaults, but is heavier for agents to customize per vault.
- **Svelte:** smaller, but has less agent familiarity and a smaller Vega ecosystem.
