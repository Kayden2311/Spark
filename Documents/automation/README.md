# Automation pipeline

The pipeline protects a small production-ready MVP without turning the repository into an operations platform.

## Local and CI gate

GitHub runs `.github/workflows/check.yml` on every pull request and on `main`. It calls the same scripts a person runs, from `Spark_Core`. `.github/workflows/title.yml` adds the check `Title` on pull requests, and `.github/workflows/auto-merge.yml` turns on [auto-merge](pull-requests.md#low-risk-changes-merge-by-themselves) for those with only low-risk files, and for listed application code after a [verdict by a second agent](pull-requests.md#verdict-by-a-second-agent):

| Check | Runs | Same thing by hand |
| --- | --- | --- |
| Code | Documentation, lint, types, tests, builds | `pnpm check` |
| Database | Fills a database with the code before the change, upgrades it, rebuilds the demo data, tests the rules inside PostgreSQL | `pnpm --filter @spark/backend db:migrate` on a database with data, then `test:database` |
| Dependencies | Fails on a known vulnerability of level high or critical, in development tools too | `pnpm check:dependencies` |
| Title | Fails when the title has another form than `type(scope): description` ([names](pull-requests.md#names)) | |

Dependencies can turn red without a change in Spark, when a vulnerability becomes known. Update the package in its own pull request. Add specialized gates only when the related behavior exists.

A missing command, unavailable dependency, zero-test suite where tests are required, cancellation, or timeout is a failure. Checks attach to the exact commit under review. Documentation-only changes may use focused documentation checks after a trustworthy classifier exists; until then, the full workflow is acceptable.

## Workflow stages

1. **Test:** deterministic checks in an isolated environment with no production secrets.
2. **Review:** owner review plus independent security/correctness review for risky changes.
3. **Merge:** merge only the tested commit after all blocking findings and required checks are resolved.
4. **Release:** build once from trusted main, promote the same artifact, run migrations separately, and smoke-test.

Stages 1 and 2 exist. A red check blocks a merge ([what GitHub enforces](pull-requests.md#what-github-enforces)). Remote CODEOWNERS, review gates, release workflows, environments, and scheduled maintenance are proposals until configured and verified on GitHub.

## Security

Pull-request code is untrusted. Use read-only tokens, isolated runners, commit-SHA-pinned actions, digest-pinned service images, structured inputs, and no production credentials. Never execute pull-request code in a privileged `pull_request_target` job. Store the tested SHA, tool versions, results, and sanitized failure artifacts.

See [designing a change](design.md), [testing](testing.md), [code review](code-review.md), [independent review](independent-review.md), [pull requests](pull-requests.md), and [several agents at once](parallel-agents.md).
