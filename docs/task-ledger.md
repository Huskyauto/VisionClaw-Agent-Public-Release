# Task ledger (fleet brief Move 2)

## Where it lives, and how Spark reads it

- Source of truth: database table `task_ledger` (owner tenant only).
- Spark's read path: a JSON file in the shared Storefront Build Insights root
  folder (`1QTlcAAOZS-tBACxRmv-xz6mV5qNAS6Cb`), rewritten in place:
  `task-ledger__production.json` (published app) or
  `task-ledger__development.json` (workspace). No API key or request to Felix.
- `attention_queue` lists tasks missed twice and still not filed. The watchdog
  also sends one Spark-line message for each batch of new escalations.

Fields per task: `task_id`, `kind`, `owner_agent`, `due_at`, `status`
(assigned, running, filed, failed, unavailable), `output_link`, `file_id`,
`verified`, `fallback_assembled`, `retry_count`, `miss_reason`, `escalated_at`.
The file carries no objectives or task text.

`verified: false` on a `filed` dependency gate row means the link is a GitHub
pull request, not a checked Drive file.

## Behavior

- Entries are created for orchestration plans and steps, `delegate_task` calls,
  filed deliverables, and four daily storefront slots (Central time): Felix
  contribution 07:05, Felix review 08:30, VisionClaw Review 07:35, Replit Agent
  07:05. Other fleet contributors are not tracked.
- A first miss reopens the task once with 30 more minutes. Only Felix's two
  slots can be rerun (his approved schedule is made due again). A second miss
  marks a slot `unavailable`, or a run `failed`, and escalates.
- A run or step that already failed is not reopened. It is escalated once, with
  its original reason.
- An owner orchestration run is complete only with a Drive file that opens. A
  run that produced none gets its step outputs filed privately as a run record.
- A final step that does not finish is replaced by a fallback-assembled file.
- The same name, content and folder files once and returns the same receipt.
- The owner digest skips items already reported unchanged in the last 30 days.

The watchdog runs on the published app's heartbeat
(`TASK_LEDGER_WATCHDOG_ENABLED=1` elsewhere). `TASK_LEDGER_DISABLED=1` turns
the ledger, watchdog and run verification off.

## Checks

```sh
npx tsx scripts/task-ledger-acceptance.ts duplicate
npx tsx scripts/task-ledger-acceptance.ts forced-fallback
npx tsx scripts/task-ledger-acceptance.ts sweep
```

These write to the workspace database and the shared Drive; they make no model
calls and send no messages.

## Dependabot gate (checked 2026-12-25)

Pull requests 30 (Stripe, installed 20.4.1) and 28 (Vite, installed 7.3.8) in
the private repository are closed without merging. Eight other Dependabot pull
requests remain open: 1, 2, 3, 8, 31, 32, 33 and 34.
