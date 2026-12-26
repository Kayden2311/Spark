---
name: spark-pr
description: Open, watch or merge a Spark pull request. Does only the step that was asked for. Use only when a person asks for it.
argument-hint: "open | watch <number> | merge <number>"
disable-model-invocation: true
---

Follow [Pull requests](../../../Documents/automation/pull-requests.md). Step: $ARGUMENTS (or the one the user asked for)

- **open:** run the checks, push the branch, fill in the template, open it against `main`. Stop there and report the link and the state of the required checks.
- **watch:** say in one line what stands in the way, in the order conflicts, comments, checks. Fix what belongs to this change, push, answer. Wait for events instead of asking GitHub again and again. Stop when the pull request is ready and say so; watching never includes merging.
- **merge:** check every point under "Merge", then merge exactly the tested commit. When a point fails, do not merge: name it.

With no step given, report the state of the pull request of this branch and change nothing.
