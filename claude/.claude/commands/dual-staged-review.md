---
description: Staged review by Claude and a Pi worker in parallel, then reconcile and debate to one list
argument-hint: <PR | branch | diff scope>
---

Do a staged review of $ARGUMENTS. In parallel, spin up a Pi agent to do the same. You and the Pi agent can both launch subagents.

- Keep the reviews independent: neither side reads the other's findings until its own list is done.
- Then reconcile the two lists. Check a finding against the code before you dispute it.
- Discuss every disagreement with Pi, with evidence from the code, for as many rounds as it takes. Concede when Pi is right, and don't cave when it isn't. If a round changes nothing, call the item unresolved.
- Present the final list ranked by severity, with who raised each finding (both, you or Pi) and how any dispute was settled. Show unresolved items with both positions.
