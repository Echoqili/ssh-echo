# OpenSpec Workflow — SSH ECHO

> Spec-driven development (SDD) for the SSH ECHO project.

## What is OpenSpec?

OpenSpec is a lightweight, file-based spec system. **Specifications are the source of truth.** Code is the implementation. Changes are tracked as folders.

## Directory Layout

```
openspec/
├── AGENTS.md              ← AI assistant quick reference
├── README.md              ← This file
├── project.md             ← Project context (tech stack, conventions)
├── specs/                 ← Stable, "always-true" capability specs
│   ├── ssh-connection/
│   ├── ssh-command-execution/
│   ├── ssh-session-management/
│   ├── sftp-file-transfer/
│   ├── database-management/
│   ├── docker-management/
│   ├── security/
│   ├── ui-product/
│   ├── persistence/
│   ├── release-engineering/
│   └── connection-library/
└── changes/               ← In-flight & archived changes
    ├── <change-name>/
    │   ├── .openspec.yaml
    │   ├── proposal.md   ← Why
    │   ├── design.md     ← How
    │   ├── tasks.md      ← Do
    │   └── specs/        ← Deltas (which capabilities change)
    │       └── <capability>/
    │           └── spec.md
    └── archive/
        └── YYYY-MM-DD-<change-name>/
```

## The 5-Phase Workflow

```
1. PROPOSE  →  2. SPECS  →  3. DESIGN  →  4. APPLY  →  5. ARCHIVE
    Why         What        How         Build         Lock
```

### 1. Propose — Why

Create `openspec/changes/<name>/proposal.md` answering:

- **Why** — What problem does this solve? Why now?
- **What Changes** — Bullet list of user-visible changes
- **Capabilities** — Which spec domains are touched (and if adding new ones)
- **Impact** — Affected files, dependencies, migrations

### 2. Specs — What (deltas)

For each capability touched, create `openspec/changes/<name>/specs/<capability>/spec.md` with:

- **Purpose** (1 sentence)
- **Requirements** with SHALL/MUST language
- **Scenarios** in GIVEN/WHEN/THEN format

When archived, these merge into the stable `openspec/specs/<capability>/spec.md`.

### 3. Design — How

Create `openspec/changes/<name>/design.md` with:

- **Context** — Current state and constraints
- **Goals / Non-Goals** — Scope boundaries
- **Decisions** — Key technical choices with rationale
- **Risks / Trade-offs** — Known downsides

### 4. Apply — Do

Read `tasks.md`, implement task by task, marking `- [x]` as you go. Run lint / type-check / tests after each task.

### 5. Archive — Lock

When all tasks are `[x]` and artifacts are stable, move the change folder to `archive/YYYY-MM-DD-<name>/`. Merge delta specs into the canonical `specs/`.

## How to Start a New Change

```bash
# 1. Create the change folder
mkdir -p openspec/changes/<change-name>

# 2. Write the proposal
$EDITOR openspec/changes/<change-name>/proposal.md

# 3. Read affected specs and write deltas
ls openspec/specs/                       # Find touched capabilities
mkdir -p openspec/changes/<change-name>/specs/<capability>
$EDITOR openspec/changes/<change-name>/specs/<capability>/spec.md

# 4. Document the design
$EDITOR openspec/changes/<change-name>/design.md

# 5. Break into tasks
$EDITOR openspec/changes/<change-name>/tasks.md

# 6. Implement, ticking tasks as you go
$EDITOR openspec/changes/<change-name>/tasks.md   # - [ ] → - [x]

# 7. Archive when done
mv openspec/changes/<change-name> openspec/changes/archive/$(date +%Y-%m-%d)-<change-name>
```

## Conventions

- **Change names**: kebab-case, e.g. `add-dark-mode`, `fix-tunnel-port-overflow`
- **Capabilities**: kebab-case singular nouns, e.g. `ssh-connection`, `database-management`
- **Scenarios**: GIVEN/WHEN/THEN, ≤ 5 per requirement
- **Tasks**: numbered `1.1`, `1.2`, `2.1`...
- **Requirements**: SHALL/MUST for normative, MAY for optional

## When NOT to Use OpenSpec

- Bug fixes that are obvious / 1-line → still write a tiny `proposal.md` + 1 task
- Throwaway scripts / experiments → no spec needed
- Pure refactors with no behavior change → still need a change, but specs can be empty

## Benefits

- **AI can stay on-rails** — specs tell AI exactly what to build
- **Humans can review intent before code** — proposal + design are skim-friendly
- **Specs survive code** — when you rewrite, specs remain the contract
- **Onboarding** — new contributors read `specs/` to learn the system

---

*Adapted from [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec) for the SSH ECHO project. Inspired by the [ssh-mcp](https://github.com/Echoqili/ssh-mcp) project conventions.*
