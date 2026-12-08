# Measuring accuracy

The held-out set in `packages/engine/fixtures/heldout/` is real forms saved from the web that no rule was ever tuned on. Scoring Fill form on them tells you how often Prefill puts the right answer in a field it hasn't seen before. `pnpm --filter @prefill/engine score` prints one row per form and then each wrong or missing field. The same test runs in `pnpm check`, and fails on a wrong fill, a filled sensitive field, a demographic answer that isn't a decline, or a crossed work authorization answer.

Wrong is the number that matters most. A missing answer costs the person one tap; a wrong one costs them noticing it, and many won't.

## Rules

- **Never tune rules against the held-out set.** Don't read its failures and then adjust a regex until they pass. The set only stays honest while no rule has seen it.
- **When a held-out form shows a bug:** copy the form out of `heldout/` into a regular test in `packages/engine/test/` before fixing anything, fix the bug against that copy, then remove the form from `heldout/` and add a new one in its place. The held-out set keeps its size, and every form in it stays unseen.
- Write the expectations from the person's side, before you run the scorer on the new form, and don't change them afterwards to match what Prefill did.
- Keep 8 to 12 forms, spread across applicant tracking systems and form builders, so one system's markup doesn't decide the score.
- `alex.json` is Alex Rivera, a made-up person. There is no "How did you hear about us" answer on purpose: the right answer changes with every site.

## Add a form

1. Pick a real, public form that is different from every fixture: another company on the same applicant tracking system counts, the same posting saved twice doesn't. Good sources: job applications Tarun meets (Greenhouse, Lever, Ashby, Workable, Meta), event sign-ups (Luma, Partiful's web form), fellowship and accelerator forms (Tally, Typeform, Airtable, Jotform, Google Forms), and booking pages.
2. Open it in a browser and let it render. Paste this in the console to copy the form without scripts, styles or classes, with hidden parts marked:

   ```js
   const root = document.querySelector("form") ?? document.body;
   for (const el of root.querySelectorAll("*")) if (getComputedStyle(el).display === "none") el.dataset.hid = "1";
   const clone = root.cloneNode(true);
   clone.querySelectorAll("script,style,svg,img,noscript,iframe,link,meta").forEach((n) => n.remove());
   const keep = /^(id|name|type|for|role|autocomplete|value|placeholder|required|multiple|maxlength|aria-.*|data-qa|selected|checked|disabled|readonly|hidden|contenteditable|tabindex|inputmode|data-hid)$/;
   for (const el of [clone, ...clone.querySelectorAll("*")]) {
     for (const a of [...el.attributes]) if (!keep.test(a.name)) el.removeAttribute(a.name);
     if (el.dataset.hid) { el.removeAttribute("data-hid"); el.setAttribute("style", "display: none"); }
   }
   copy(clone.outerHTML);
   ```

3. Save it as `packages/engine/fixtures/heldout/<system>-<organization>.html` with a header comment: the source URL, the posting or event name, the date, and anything you cut. Cut long paragraphs and very long option lists, and keep the options Alex would pick.
4. Check it holds no one's personal data: no filled values, no names or emails other than the organization's own placeholders. Replace any other email address with `[email removed]`.
5. Write `<name>.json` beside it, shaped like the others (the `Expectation` type in `packages/engine/test/heldout.score.test.ts`):
   - `field` finds the field by `id`, by `name` (a radio or checkbox group shares one), by the start of its question (`label`), or, for radio buttons or checkboxes without a shared name, by the buttons' own labels in order (`radios`).
   - `want` is `fill` (one of `accept` belongs there), `decline` (a demographic question, answered with the option that declines, or "No"), `leave` (Prefill must not touch it) or `needYou` (the person has no saved answer, so it should stay empty for them).
   - `accept` lists every answer the person would be happy with. A link may be compared without its `https://`; a phone matches on its digits.
   - `options` gives a searchable dropdown's choices. Greenhouse and Ashby load them only when the box opens, so the saved page has none; the scorer opens a stand-in list with these options.
   - `sensitive: true` marks a field that must never be filled.
   - List every visible field. Anything Prefill fills that isn't listed counts as wrong.
6. Run `pnpm --filter @prefill/engine score`.

## What the score doesn't cover

- It scores Fill form, not the list under a clicked field. A person who clicks and picks sees the same values, but chooses for themselves.
- The test DOM (happy-dom) does no layout, so every field counts as on screen unless the page hid it. Like browsers, it doesn't enforce `maxlength` on a value set by script.
- Searchable dropdowns run against the stand-in list, not the page's own script. A box that calls itself a combobox but has no `options` in the expectations (a phone box with a country picker) is read by its typed value.
- A list that starts on a real option (no placeholder) counts as empty until Prefill changes it.
- Not in the set yet: a Google Form (the two public ones found needed sign-in or had closed) and a Google Calendar booking page (its form appears only after picking a time slot).
