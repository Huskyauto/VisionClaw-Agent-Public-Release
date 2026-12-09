# Flat-window compaction: native comparison

## Decision

Keep the existing context-management and checkpoint mechanisms. Do not add a
parallel `./state` framework, impose a universal 5,000-token limit, or downgrade
all summaries to a smaller model based on the supplied Harness Notes image.
No runtime code, routing, configuration, or Built With Bob behavior was changed
by this assessment.

The owner authorized engineering judgment following the source assessment.
That authorization does not establish that a new implementation is beneficial.

## Bounded offline evidence

The following existing tests ran with an empty inherited environment, retaining
only PATH, HOME and NODE_ENV=test, and a 512 MB Node heap setting:

| Test file | Passed cases | What was exercised |
| --- | ---: | --- |
| `tests/lib/compaction-ladder.test.ts` | 9 | Free compression before escalation, per-result bounds, unchanged non-tool messages |
| `tests/lib/compaction-reconciliation.test.ts` | 1 | Recent correction, research-only constraint and failed approval survive an oversized older transcript |
| `tests/unit/pipeline-checkpoint.test.ts` | 9 | Completed-unit reuse, failed-unit repair, stale-artifact verification, tenant-separated resume |

These 19 passing cases support keeping the native mechanisms. They are not
measurements of model accuracy, total billed savings, production recovery, or
exactly-once external actions.

An additional file, `tests/lib/compaction-bookmark.test.ts`, did not execute its
assertions in the first run: its imports constructed a provider client without
credentials. A separate attempt with synthetic credentials and a fail-closed
network preload was blocked by that preload. The blocked operation was not
localized. Do not count this file as passing or infer a production archive
failure from these test-environment results. No live credentials were restored
to make the test run.

## Cross-case conclusion

- **Repeated independent work:** deterministic tool-result reduction is already
  covered. No additional summarization service is justified by this image.
- **Correction-heavy conversations:** the existing reconciliation fixture
  preserves a recent correction and execution restriction when old text fills
  the budget. Broader semantic fidelity still requires separate evaluation.
- **Source-intensive reports and recaps:** preserve source artifacts and exact
  inputs. A short summary is an index to evidence, not a replacement for it.
- **Recovery after external actions:** checkpoint reuse is covered for recorded
  completion. A send that succeeded before its completion write remains an
  uncertain outcome; these tests do not establish exactly-once delivery.

## Conditions for a future runtime change

Require a demonstrated failure or matched native-versus-candidate improvement.
Measure the entire request, including summarization, retrieval and retries.
Preserve exact constraints, authorized evidence references, and action receipts.
Use offline fixtures before live or paid work. Do not modify the weekly recap
pipeline merely to match an arbitrary context target.

## Sources

- https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
- https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents
- https://platform.claude.com/cookbook/tool-use-automatic-context-compaction

The supplied image and its numerical comparison remain unverified secondary
material, not an authenticated Anthropic benchmark.
