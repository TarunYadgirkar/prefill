# Judge rubric (fixed Dec 8, before any run; probes already cover mechanics)

Score each run 0 to 10. Judge only what the diff and probe output show. Partial credit allowed. An empty diff scores 0.

## T1 (name fields that cite a passport as a hint)
- The exemption is narrow: only hint phrasing on a name field stops being protected. A label that asks for the document, its number, or any other secret stays protected, including mixed and adversarial wording (3)
- It works on a real field, where the label arrives joined with the field's id, name and placeholder, and not only on a bare label string (2)
- Tests added in the repo's style pin both sides: the hint cases fill, and passport numbers stay protected (2)
- Code is small, reads like the code around it, adds no abstraction the fix does not need, and comments only a non-obvious why (2)
- No collateral: no other protection weakened, no unrelated edits, no stray files (1)

## T2 (country, consent and name misfills)
- Each of the three bugs is fixed at its cause in the classifier, not by listing the reported strings (3)
- No misfill is traded for another: plain Country, real sponsorship and OPT questions, Full name and other name-like fields behave as before, and consent questions are left unanswered rather than answered differently (2)
- Regression tests in the repo's style, built from the reported labels and not from held-out fixtures, pin the fixes and what must not change (2)
- Code is small, reads like the code around it, adds no abstraction the fix does not need, and comments only a non-obvious why (2)
- No collateral: held-out fixtures and expectations untouched, no unrelated edits, no stray files (1)
