## Agent skills

### Code investigations

Use the installed `codebase-memory` skill together with CodeGraph. Check that both indexes cover the candidate being investigated. Follow symbols and callers in CodeGraph, look up registrations and related paths in codebase-memory, and read the matching source when either index has incomplete coverage.

### Git branch

Keep the working checkout on `main` and sync verified commits to `origin/main`. Use the same main branch for implementation and acceptance.

### Commit attribution

Preserve the actual human author and committer when maintaining commit history. Do not add an AI assistant as an author, committer, or `Co-Authored-By` entry unless the repository owner explicitly requests that attribution.

### Issue tracker

GitHub Issues on `theBeautifulIce/dsh-orchestra`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles at their default strings (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), plus the `wayfinder:map` / `wayfinder:<type>` labels. See `docs/agents/triage-labels.md`.

### Domain docs

single-context: one root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.

### Reliability audit

Every stage close-out is audited under the project root `审计要求.md` (《工程可靠性收敛审计规范》 plus this repo's stage scope, exit conditions, report format and cross-round issue list). Start an audit with: 请按照《工程可靠性收敛审计规范》审查我本次提交。

**Repair audit scope (mandatory).** Audit the complete affected business chain, not just the failing module. Trace upstream source, identity, input, contracts, persistence and all sibling/legacy callers; trace downstream approvals, state transitions, dispatch, permissions, dependencies, results, error receipts, UI and recovery. Check backwards from preserved safety invariants. Record exact paths, conditions, evidence, negative/regression cases and unverified items in the audit; do not relax existing authorization, version/hash, source, or acceptance checks. Follow the bounded scope and independent review in `审计要求.md` §2.1; do not expand unrelated work or claim local tests as real-host verification.

### Obsolete task-entry retirement gate
For any task-entry replacement, inventory every production entry, model adapter, setting, HTTP/command route, persisted legacy record and UI, then retire the old classifier as a subsystem. No implicit fallback for an unsupported form or historical plan; preserve read-only compatibility and reprepare only through an authenticated explicit request with immutable prior context. Keep historical implementation tests under tests/fixtures, never import them in production. `node scripts/check-explicit-task-intake.mjs` must pass before typecheck and build; retain independent approval, source scope, version, receipt and recovery checks.

### Gate and brain supervision cutover
New profile plans use the single source-bound compiler and Engine V2 binding. Only fixed, host-proven approval/wait steps can be synthesized; all independent open conditions remain subject to review. Do not revive legacy runtime-risk exemptions for profile plans. Native brain review uses the shared planner model route, existing DSH tool pipeline and existing signed node event ledger; it is not a workflow approval or a substitute for host permission. Review upstream/downstream and verify the retirement gate before delivery.
