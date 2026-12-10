---
sidebar_position: 5
title: AI agents
description: Machine-readable documentation and the official traces.gl development skill.
---

# Working with AI agents

traces.gl publishes human documentation, page-level Markdown, a curated `llms.txt` index, and two
small skills. These layers let an agent retrieve only the context needed for a task instead of
injecting the entire documentation site into every conversation.

## Machine-readable documentation

Start with the `llms.txt` file at the documentation site's root. It links to Markdown versions of the getting-started guides,
WebMCP contract, architecture notes, loaders, React components, and API references. The production
site generates and validates these files from the same sources as the rendered documentation.

`llms.txt` is a discovery index, not crawler policy, a training opt-out, or an instruction to load
every linked page. Fetch only pages relevant to the current task.

## Install the development skill

The repository includes the official `tracevis-dev` Agent Skill:

```bash
npx skills add openai/traces.gl --skill tracevis-dev
```

Use it for library integration, trace ingestion, rendering, performance diagnosis, WebMCP host
integration, or repository contributions. A useful prompt names the trace format, desired UI,
scale, and observable success condition:

> Use the tracevis-dev skill to add a Chrome Trace viewer for traces around 100 MB. Verify the installed
> APIs, load a representative trace in a real browser, and report memory, console, and rendering
> evidence.

The skill treats installed package exports and TypeScript declarations as authoritative. Current
website documentation can describe APIs newer than an application's installed version.

## Control a viewer with Codex

The separate `tracevis-webmcp` plugin contributes the `tracevis` skill, which operates a traces.gl
page the user has already opened. It does
not install a local-file server or grant Codex general browser access. The skill can inspect bounded
selected-span context, traverse cycle-safe dependency neighborhoods, summarize latency, and explain
a duration-plus-wait critical-path candidate while preserving explicit truncation and completeness
evidence. It can also start and revisit a durable, bounded “Why slow?” session that keeps observed
facts, conservative hypotheses, confidence, peer comparisons, and suggested allowlisted actions
separate. See the [WebMCP guide](webmcp) for the tool contract, prompts, and security boundary.
Local SQL remains a user-facing, browser-local analysis surface and is not exposed as an
unrestricted WebMCP tool.

## Repository automation

The root `AGENTS.md` records architecture, rendering-performance, validation, and WebMCP safety
rules for coding agents. CI builds the site and checks that `llms.txt` and representative Markdown
pages exist, contain useful content, and do not reference missing generated pages.

The offline cases under `test/llm` validate skill structure and expected safety properties without
calling a model or requiring an API key. Versioned WebMCP golden interactions additionally validate
direct-tool argument shapes, minimal browser round trips, documented recipe coverage, and references
to prior tool results.
