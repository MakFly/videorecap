# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Bun.serve with HTML imports, React 19, Tailwind 4 (decided in `docs/prd/01-webapp-locale.tasks.md`), shadcn/ui
components in `apps/web/src/components/ui/` with lucide icons. Dark theme whose values were measured on affectui.com
(11/12/2026), in `apps/web/src/styles.css`.

## Users

A developer or student on their own Linux machine, often with an NVIDIA GPU, who turns recorded lectures, meetings and tutorials into written reports. They queue videos in batches of five or more and read the finished report inside the app (answers from the product owner, 10/12/2026).

## Product Purpose

videorecap transcribes a video locally with faster-whisper, optionally reads the slides and code shown on screen, and has Claude (or a model served on the same machine) write a structured report: meeting, lecture, tutorial or generic. Success is a report whose every timestamp exists in the transcript and that the reader trusts without rewatching.

## Positioning

Everything except the writing model runs on the user's machine, with their hardware; the report types are plain Markdown files the user can edit or add.

## Capabilities and Constraints

- Single user, bound to 127.0.0.1, no accounts.
- One job at a time (one GPU); jobs resume at the first unfinished step.
- The API key never passes through the UI.
- Copy is French by default (inferred from the owner's language; open decision for an English UI).

## Evidence on Hand

No screenshots, logos or user quotes exist yet. Do not invent any.

## Product Principles

- The report is the product: reading it comes before managing jobs.
- The queue is always visible, because videos arrive in batches.
- Say what the machine can and cannot do (GPU, key, local server) instead of failing late.
