# Admin console in the member app's look: implementation plan

> **For any AI tool or person:** work through the tasks in order, one commit per task, and tick the boxes as you go. Read [AGENTS.md](../../AGENTS.md) first; its section "Before saying that something is done" applies to every task.

**Goal:** `/admin` looks and feels like the signed-in member app (`/w/...`): same colours, type, shapes, density and shell. Nothing it does changes.

**Architecture:** The member app's tokens already sit on `:root` in `src/app/_ui/app.css` (`--sp-*`). The admin's own tokens (`--adm-*`) become aliases of them, so the console follows the member app from then on. Then the shell and the shared pieces take the member app's measurements, then each screen is checked. A test keeps the two from drifting apart.

**Tech stack:** Next.js, React, plain global CSS, Vitest. No new dependency.

**Paths** are relative to `Spark_Core/frontend` unless they start with `Documents`.

## Why it looks different today

Seen on 2026-12-26 at 1440 px, with `/w/northstar-labs` next to `/admin`:

| | Member app | Admin console |
| --- | --- | --- |
| Accent | Violet `#5b4ee8` | Blue `#2563eb`, with blue glows |
| Background | Flat | Moving dots and two blurred glows |
| Sidebar | 232 px, grey, items 30 px, the person at the bottom | 248 px, white, items 38 px, a collapse button at the bottom |
| Top bar | 52 px, breadcrumbs only | 60 px, breadcrumbs, "View site", account menu |
| Shape | 4, 6 and 10 px by meaning | Mostly 12 px, also 5, 7, 8, 9, 10, 14 px and pills |
| Text | 13 px base, seven sizes, headings 600 | 14 px base, eleven sizes, headings 700, uppercase labels |
| Key numbers | One bordered strip | Separate cards that lift and shine |

## Decisions

1. **The target is the member app after sign-in,** not the public landing page. The member app's own rules are in the [restyle design](2026-11-05-member-app-restyle-design.md): colour roles, shape, depth, type. They now hold for the console too. Its sentence "the admin console is not touched" is replaced by this plan.
2. **Kept, because staff need it:** the section groups, the collapsible sidebar with the `[` key, "View site", the number badges, every chart and its data colours.
3. **Charts keep their series colours** (`_ui/viz/palette.ts`). Only the frame around them changes, and with it the frames on the member Insights pages.
4. **The account menu goes.** As in the member app, the bottom of the sidebar shows avatar, name and a "Sign out" button. The role stands where the member app shows the email.

## Global constraints

- Change `src/app/admin/**`, the token block of `src/app/_ui/viz/viz.css`, the tests named here, and the documents in Task 7. Nothing else: no backend, no route, no text that a test asserts, no other screen.
- Keep every accessible name, role, `aria-*`, `data-*` hook and class name that a test queries.
- Font sizes only through `--adm-text-*`; radius only `--sp-r1` (chips), `--sp-r2` (buttons, inputs, cards, rows), `--sp-r3` (menus, dialogs, drawers, toasts), `50%` for people and dots.
- The accent means "you can act here": primary button, selection, focus, current item, count. Never decoration.
- No horizontal page scroll at 390 px. Everything works under `prefers-reduced-motion: reduce`.
- English only. No test is skipped, loosened or deleted. The only expectations that may change are the ones listed in Tasks 1 and 2.

## Review focus

1. A staff member with one role (`contentmod@spark.app`) sees a short sidebar and no empty groups.
2. With the sidebar collapsed, "Sign out" and the tooltips still work, by keyboard too.
3. Long names and emails at 390 px are cut with an ellipsis and do not widen the page.
4. Focus is visible on every link, button, tab, table row action and field.
5. Dialogs, the report drawer and row menus are not cut off by the sidebar or by a panel.

---

### Task 1: One set of tokens

**Files:** modify `src/app/admin/admin.css`, `src/app/_ui/viz/viz.css` (token block only), `src/app/admin/_lib/format.ts`, `src/app/admin/layout.tsx`, `src/app/admin/analytics/system-health.tsx`, `src/app/admin/campaigns/page.tsx`, `src/app/admin/reports/page.tsx`, `src/app/admin/users/page.tsx`, `src/app/admin/_components/overview-tiles.tsx`, `tests/admin-communities.test.tsx`; delete `src/app/admin/_lib/font.ts`; create `tests/admin-style.test.ts`.

**Produces:** the names `--adm-accent`, `--adm-accent-hover`, `--adm-accent-ink`, `--adm-accent-soft` (they replace `--adm-blue*`), and `TONE_DOT` with the values below.

- [ ] **Step 1: Write the failing test** `tests/admin-style.test.ts`:

```ts
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const css = readFileSync(path.resolve(__dirname, "../src/app/admin/admin.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
const tokens = /\.admShell,\s*\.admCentered,\s*\.admToasts\s*\{([\s\S]*?)\n\}/u.exec(css)?.[1] ?? "";
// The tones hold their hex values, because the charts need them too (TONE_DOT).
const rules = css.replace(tokens, "").replace(/^\.admTone-\w+ \{[^}]*\}$/gmu, "");
const COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(/giu;

it("takes every colour from the member app", () => {
  expect(tokens).toContain("--adm-accent: var(--sp-accent)");
  expect(tokens.match(COLOUR)).toBeNull();
  expect(rules.match(COLOUR)).toBeNull();
});

it("uses the member app's three radii", () => {
  const values = [...rules.matchAll(/border-radius:\s*([^;}]+)/gu)].flatMap(([, value]) => value!.trim().split(/\s+/u));
  const allowed = /^(var\(--sp-(r[123]|mark)\)|50%|0|inherit)$/u;
  expect([...new Set(values.filter((value) => !allowed.test(value)))]).toEqual([]);
});

it("uses only the type steps and no uppercase labels", () => {
  const sizes = [...rules.matchAll(/font-size:\s*([^;}]+)/gu)].map(([, value]) => value!.replace("!important", "").trim());
  expect([...new Set(sizes.filter((size) => !/^(var\(--adm-text-\w+\)|inherit)$/u.test(size)))]).toEqual([]);
  expect(rules).not.toMatch(/text-transform:\s*uppercase/u);
});

it("has no decorative gradient or glow", () => {
  const gradients = [...rules.matchAll(/([^{}]+)\{[^{}]*(?:linear|radial)-gradient/gu)].map(([, selector]) => selector!.trim());
  expect(gradients).toEqual([".admSkeleton"]);
  expect(css).not.toMatch(/--adm-glow|admBackdrop|admGlow/u);
});
```

- [ ] **Step 2: Run it.** `pnpm --filter @spark/frontend exec vitest run tests/admin-style.test.ts` fails in all four tests.
- [ ] **Step 3: Replace the token block** in `admin.css`:

| Admin token | Value |
| --- | --- |
| `--adm-font-stack` | `var(--sp-font-stack)` |
| `--adm-ink`, `--adm-text`, `--adm-muted`, `--adm-faint` | `var(--sp-ink)`, `var(--sp-text)`, `var(--sp-muted)`, `var(--sp-faint)` |
| `--adm-subtle` | `var(--sp-muted)` (`--sp-faint` is too light for text) |
| `--adm-line`, `--adm-line-soft`, `--adm-line-strong` | the `--sp-line*` token of the same name |
| `--adm-canvas`, `--adm-surface`, `--adm-hover` | `var(--sp-canvas)`, `var(--sp-surface)`, `var(--sp-hover)` |
| `--adm-surface-alt` | `var(--sp-canvas)` |
| `--adm-accent`, `--adm-accent-hover`, `--adm-accent-ink`, `--adm-accent-soft` | the `--sp-accent*` token of the same name |
| `--adm-red`, `--adm-red-dark` | `var(--sp-danger)`, `var(--sp-danger-hover)` |
| `--adm-green`, `--adm-green-soft` | `var(--sp-done)`, `var(--sp-done-soft)` |
| `--adm-ring` | `var(--sp-ring)` |
| `--adm-shadow-xs`, `--adm-shadow-md`, `--adm-shadow-lg` | `var(--sp-e1)`, `var(--sp-e2)`, `var(--sp-e3)` |
| `--adm-text-3xs`, `-2xs`, `-xs`, `-sm` | `var(--sp-t11)`, `var(--sp-t12)`, `var(--sp-t13)`, `var(--sp-t13)` |
| `--adm-text-md`, `-lg`, `-xl` | `var(--sp-t14)`, `var(--sp-t16)`, `var(--sp-t16)` |
| `--adm-text-2xl`, `-3xl`, `-4xl`, `-5xl` | `var(--sp-t20)`, `var(--sp-t20)`, `var(--sp-t24)`, `var(--sp-t24)` |
| `--adm-sidebar` | `232px` |
| Remove | `--adm-blue*`, `--adm-navy`, `--adm-glow*`, `--adm-shadow-lift`, `--adm-radius*`, every `--adm-rail*` |

  Where `--adm-blue-dark` coloured text, use `--adm-accent-ink`; on the hover of the primary button, use `--adm-accent-hover`.
- [ ] **Step 4: Replace the colours written out in the rules:** greys such as `#eef1f5`, `#f1f4f9`, `#f3f6fb` become `var(--sp-sunken)`; pale reds become `var(--sp-danger-soft)` and dark reds `var(--sp-danger)`; ambers become `var(--sp-review)` and `var(--sp-review-soft)`; blue borders become `var(--sp-line-strong)`; `#fff` becomes `var(--sp-surface)`; the dark toast becomes `var(--sp-ink)`; a transparent colour becomes `color-mix(in srgb, var(--sp-ink) 32%, transparent)` with the member token it stands for. Blue focus shadows on fields become `var(--sp-ring)`. The avatar becomes flat: `--sp-accent-soft` with `--sp-accent-ink` letters, like `.appShell .avatar`; the large community mark becomes flat `--sp-ink`.
- [ ] **Step 5: Set the tones** in `admin.css` (one rule per line, as now) and the same dots in `TONE_DOT` in `format.ts`:

| Tone | fg | bg | dot |
| --- | --- | --- | --- |
| neutral | `#5c6474` | `#f0f1f4` | `#5c6474` |
| blue | `#1f6fe5` | `#eaf2fe` | `#1f6fe5` |
| green | `#0e7c3a` | `#e8f5ee` | `#0e7c3a` |
| amber | `#b45d00` | `#fdf3e7` | `#b45d00` |
| red | `#c8303a` | `#fdf0f1` | `#c8303a` |
| violet | `#4337c9` | `#efedfd` | `#6250d6` |
| navy | `#1c1d29` | `#f0f0f5` | `#1c1d29` |

  Update the six hex values in "draws each Health mix slice in its table badge's dot colour" (`tests/admin-communities.test.tsx`) to these dots. That test stays otherwise as it is.
- [ ] **Step 6: Replace the hex colours in the five TSX files** (`STATUS_HEX`, `STATUS_AMBER` and the `InlineBar` colours) with `TONE_DOT.red`, `.amber`, `.green`, `.blue` or `.neutral`. Afterwards `git grep -nE "#[0-9a-fA-F]{6}" src/app/admin -- "*.tsx"` finds nothing.
- [ ] **Step 7: Alias the `--viz-*` tokens** of colour, line, ring, radius (`--viz-radius` and `--viz-radius-sm` are both `var(--sp-r2)`) and shadow in `viz.css` in the same way. Leave everything below the token block.
- [ ] **Step 8: Remove the second copy of the font:** delete `_lib/font.ts` and its two uses in `layout.tsx`. The root layout already loads the same typeface as `--sp-font`.
- [ ] **Step 9: Verify.** `tests/admin-style.test.ts` passes, then `pnpm --filter @spark/frontend lint`, `typecheck` and `test`. Look at `/admin` and at `/w/northstar-labs/insights`.
- [ ] **Step 10: Commit** `feat(admin): take colours, type and shape from the member app`.

### Task 2: The shell

**Files:** modify `src/app/admin/layout.tsx`, `src/app/admin/admin.css` (sidebar, top bar, page, responsive); test `tests/admin-console.test.tsx`.

- [ ] **Step 1: Write the failing test** in `tests/admin-console.test.tsx`, next to the sidebar test, rendering the layout the way that test does: "shows who is signed in at the bottom of the sidebar". Inside the element with id `admin-navigation` it finds the person's name, their first role in `ROLE_ORDER` (for example "Super admin", followed by "+4" when they hold five) and a button named "Sign out"; clicking it calls `logout` once; no button's name starts with "Account:".
- [ ] **Step 2: Run it;** it fails.
- [ ] **Step 3: Replace `AccountMenu` with `SidebarUser`** in `layout.tsx`: `Avatar` in size `sm`, name, role line with the email as its `title`, and an icon button with `aria-label="Sign out"` that calls `logout`. It stands in `.admSidebarFoot` below the collapse button. When the sidebar is collapsed, the avatar and the button stand under each other and use the existing tooltip.
- [ ] **Step 4: Remove `SignalParticles` and `.admGlow`** from the layout, and their rules.
- [ ] **Step 5: Take the measurements of the member shell** from `app.css`:

| Part | Like | Values |
| --- | --- | --- |
| `.admSidebar` | `.sidebar` | background `--sp-side` |
| `.admBrandRow`, `.admTopbar` | `.sidebarTop`, `.spTopbar` | 52 px high; top bar padding `0 24px` |
| `.admNav`, `.admNavLink` | `.sidebarPanel`, `.navItem` | padding 8 px; items 30 px, 13 px text, gap 9 px, icons 16 px, `--sp-r2` |
| Current item | `.navItem.active` | `--sp-side-active`, `--sp-accent-ink`, icon `--sp-accent` |
| `.admNavGroupLabel` | `.sideProjectsTitle` | 11 px, 600, `--sp-muted`, normal case |
| `.admNavCount` | `.navBadge` | solid accent, white, `--sp-r1` |
| `.admSidebarFoot` | `.sidebarFoot` | with the parts `.sidebarUser` and `.signOutBtn` |
| `.admCrumbs` | `.spCrumbs` | 13 px, links with padding `3px 5px` and a hover fill |
| `.admMain` | `.appMain` | padding `20px 24px 64px`, no maximum width |
| `.admPageHeader h1`, `.admPageLead` | `.spPageHeader h1`, `.spPageLead` | 20 px, 600, `-.015em`; 13 px |

  In the collapsed state the icons must stay centred on the 64 px rail: with 8 px nav padding and 16 px icons, the link's own padding is 16 px there.
- [ ] **Step 6: Phones:** the drawer starts under the 52 px top bar, as `.sidebar` does; the person and "Sign out" stay visible in it, only the collapse button is hidden.
- [ ] **Step 7: Verify** as in Task 1, then in the browser: collapse with the button and with `[`, tooltips, Escape, phone drawer, keyboard only.
- [ ] **Step 8: Commit** `feat(admin): give the console the member app's shell`.
- [ ] **Step 9: Stop.** Show the person `/admin` and `/w/northstar-labs` side by side at 1440 px and wait for their yes before Task 3.

### Task 3: Shared pieces

**Files:** modify `src/app/admin/admin.css`, and `_components/ui.tsx`, `trend-cards.tsx`, `reason-dialog.tsx`, `drawer.tsx`, `bento.tsx` only where a class is not enough. Existing tests `admin-bento`, `admin-trend-cards`, `admin-reason-dialog`, `dialog-focus`.

- [ ] **Step 1: Buttons and fields:** `.admBtn` 30 px with `0 11px`, `.admBtnSm` 26 px, `.admIconBtn` 28 px, primary without lift; `.admSearch`, `.admSelect`, `.admDate` 30 px; the note field like `.spTextarea`.
- [ ] **Step 2: Tabs and switches:** `.admTab` like `.spTabs button` (38 px, accent line); `.admSegmented` like `.spSegment`.
- [ ] **Step 3: Key numbers as one strip:** `.admTrendCards` becomes one bordered surface with hairlines between its cells, like `.spStats`: 20 px value, 12 px label in normal case, sparkline kept. Keep the two `grid-template-columns` declarations word for word, because `admin-trend-cards.test.tsx` reads them. `.admKpis` and `.admKpiCard` follow the same look.
- [ ] **Step 4: Cards and tables:** `.admCard`, `.admPanel` like `.spPanel` (head 48 px, `10px 16px`, title 14 px 600), no shadow change on hover; `.admTable` like `.spTable` (head 32 px and 11 px, rows 44 px, `6px 12px`).
- [ ] **Step 5: Motion:** `.admLift` keeps its class, because tests query it, but loses movement and shine: delete `adm-sheen`, `.admLift::after` and the `translateY`. Only things that open something (`.admPersonCard`, `.admBoardCard`, linked key numbers) go to `--sp-e2` on hover, inside the `prefers-reduced-motion: no-preference` query.
- [ ] **Step 6: Floating layers:** `.admMenu`, `.admFacetPanel`, `.admDialog`, `.admDrawer`, `.admToast` with `--sp-r3` and `--sp-e3`; dialog title 16 px.
- [ ] **Step 7: States:** `.admEmpty`, `.admError`, `.admSkeleton`, `.admCenteredCard` like `.spEmpty`, `.spAlertDanger`, `.spSkeleton`, `.wsStateCard`.
- [ ] **Step 8: Verify** as in Task 1. In the browser: a reason dialog, a row menu in the last table row, a filter panel, an empty search, a toast.
- [ ] **Step 9: Commit** `feat(admin): draw shared pieces like the member app`.

### Tasks 4 to 6: The screens

The same steps for each task. Change CSS first, markup only when CSS cannot do it.

- [ ] **Task 4: Insights.** `/admin`, `/admin/analytics` with System health. Tiles line up in height; the status banner, checks and gauges use the tones; `.admEyebrow` in normal case.
- [ ] **Task 5: Moderation.** `/admin/reports` with the queue, detail and `J`/`K` shortcuts, `/admin/communities`, `/admin/communities/{id}`, `/admin/campaigns` as board and list. Board columns like the member board: `--sp-sunken`, `--sp-r2`. `PostPreview` looks like a post.
- [ ] **Task 6: Administration.** `/admin/users` as cards, table and "Roles & access", `/admin/users/{id}`, `/admin/billing`, `/admin/audit`.

For each:
1. Compare every screen with a member screen of the same kind at 1440 px: tables with `/w/northstar-labs/members`, charts with `/w/northstar-labs/insights`, boards with a project board.
2. Look at 390 px and with reduced motion, and go through the screen with the keyboard.
3. Open it with a role that sees less (see [test accounts](../admin-test-accounts.md)).
4. Run `lint`, `typecheck`, `test`. Commit `feat(admin): <screens> in the member app's look`.

### Task 7: Clean up, documents, review

- [ ] Delete `adm*` rules that no TSX file uses any more.
- [ ] Update `Documents/context.md` where it describes the admin look, if it does, and add a line at the top of the [restyle design](2026-11-05-member-app-restyle-design.md): "Since 2026-12-26 the admin console follows these rules too."
- [ ] Run `pnpm check`. If suites exceed their time limit, follow the note in `Documents/automation/testing.md`.
- [ ] Take pictures of every admin screen at 1440 and 390 px, outside the repository.
- [ ] Ask one reviewer who did not write this (another tool is welcome) to look for behavior that changed: `git diff` of `*.tsx` should show markup and classes only, apart from `SidebarUser`.
- [ ] Commit `chore(admin): remove unused console styles`. Do not push, open or merge a pull request unless the person asks for it.

## Done means

- [ ] Someone who sees `/w/northstar-labs` and `/admin` next to each other takes them for one product.
- [ ] `tests/admin-style.test.ts` passes; no other test was removed or loosened.
- [ ] All eight sections checked at 1440 px, 390 px, with reduced motion and by keyboard.
- [ ] The report lists commands with their results, what nobody tried, and what a person has to decide.
