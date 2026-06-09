# OpenSpec Project

This project uses **OpenSpec** for spec-driven development. Specifications are the source of truth.

See [README.md](README.md) for the workflow overview and [project.md](project.md) for project context.

## Conventions

- `openspec/specs/<capability>/spec.md` defines WHAT each capability must do
- `openspec/changes/<change-name>/proposal.md` describes WHY a change is needed
- `openspec/changes/<change-name>/design.md` describes HOW the change is implemented
- `openspec/changes/<change-name>/tasks.md` is the implementation checklist
- `openspec/changes/<change-name>/specs/<capability>/spec.md` deltas which capabilities are modified

## Quick Commands

| Action | Command |
|--------|---------|
| List active changes | Read `openspec/changes/` (skip `archive/`) |
| View a change | Read files in `openspec/changes/<name>/` |
| Mark a task done | Edit `tasks.md`, change `- [ ]` to `- [x]` |
| Archive a complete change | `mv openspec/changes/<name> openspec/changes/archive/<date>-<name>` |

## Rules for AI Assistants

1. **Read specs first** — Before implementing, read `openspec/specs/<capability>/spec.md` for the affected capabilities
2. **Match existing patterns** — Code style, naming, and architecture must follow what's already in the repo
3. **One change at a time** — Each `openspec/changes/<name>/` is one focused unit of work
4. **Update tasks as you go** — When implementing, mark `- [x]` immediately after completing each task
5. **Archive on completion** — All tasks `[x]` + design & specs finalized → move to `archive/`
6. **No premature scope** — Don't add features, refactor, or "improve" code beyond what the change requires
