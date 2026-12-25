# Design standard

Modeled on Handy (com.pais.handy): quiet, settings-style, one accent. Use it for every Prefill surface and as the template for Tarun's other apps.

## Layout
- Mac: sidebar of icon + label rows; the selected row is a filled accent pill with white text. Brand at the top, a one-line iCloud status at the bottom. The version is under About in Settings.
- Content is a column of groups. Each group: a plain sentence-case title, then one rounded card (radius 10, 1px border, no shadow) whose rows are split by hairlines.
- A row is: label (and optional info icon) on the left, the control on the right. Row padding 12 × 16.
- iPhone: `.insetGrouped` lists give the same groups; one tab per job.
- Extension: same card and row inside the pill and the review panel, with no section labels. A question the person has to answer is tinted.

## Type
- System sans (SF Pro / `system-ui`) everywhere. Monospace only for versions, paths and codes.
- Page title 20 semibold. Row label 13.5 regular. Secondary text 12 gray. Section title 13 semibold. No uppercase labels.

## Color
One accent (Prefill blue) for selection, toggles and the primary button. Everything else is neutral gray.

| token | dark | light |
| --- | --- | --- |
| canvas (window) | #242424 | #F4F4F3 |
| surface (card) | #2D2D2D | #FFFFFF |
| surfaceSubtle (control) | #383838 | #F0F0EF |
| ink | #F2F2F2 | #1C1C1E |
| pencil | #9B9B9B | #6E6E73 |
| rule | #3C3C3C | #E3E3E1 |
| fill (accent) | #4F78DD | #3A64D0 |
| onFill | #FFFFFF | #FFFFFF |

Saved green, needs-you amber and danger red stay for status only.

## Controls
- Secondary button: control gray, 1px border, radius 6, 13 medium.
- Primary button: accent fill, white text, radius 6. One per screen.
- Dropdowns and fields: control gray, 1px border, radius 6, right-aligned in the row.
- Badges: only for a state that needs action, such as the Inbox count. Everything else is plain secondary text.

## Words
- Say what a person applying for jobs would say: "my info", "saved answers", "fill". No code names (Vault, V2, CloudKit, OAuth, commit, receipt).
- Sentence case everywhere. Short.
- Add a helper line only when the label isn't enough.

Sources: `SharedUI/Palette.swift`, `SharedUI/Components.swift`, `packages/extension/src/ui/tokens.ts`, `packages/extension/src/popup/popup.css`.
