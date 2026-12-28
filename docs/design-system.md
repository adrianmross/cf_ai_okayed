# okayed design system

`packages/design` (`@okayed/design`) is okayed's own design system. It stands alone, and both apps (the web demo
and the playground) are built only from it. It has four layers:

| Layer | Path | What |
|---|---|---|
| Tokens | `src/styles/okayed.css` | Colour, type, radius and motion as CSS variables with shadcn's names, light and dark, plus Tailwind v4 `@theme`. |
| shadcn/ui | `src/ui/*` | The latest new-york-v4 components, copied from shadcn's repository as shadcn intends, with `cn` from the `cn` package. |
| AI Elements | `src/ai/*` | Conversation, message, tool call and shimmer, adapted from Vercel's AI Elements (Apache-2.0) to these tokens, without the heavy markdown and highlighting stack. |
| okayed | `src/okayed/*` | The pieces that are okayed's own: action tiles, tokens, the living rosette, the approval card, receipts, rule tiles and the Shortcuts-style rule editor. |

The same pieces install into any shadcn app from okayed's registry (below).

## The idea

okayed is a permission system for AI agents, so it should feel like part of the operating system: as plain and quick
as Apple Shortcuts, with the same few shapes everywhere. Approving is a gesture on one specific thing. A rule is a
Shortcut: pick a coloured action, tap the words that matter, and read back a sentence. So:

- **Quiet ground, coloured actions.** Neutrals are cool and calm. A tile's colour says what kind of thing it is.
- **One accent.** Cobalt is the primary button, your own words in the chat, the selected thing and the focus ring.
- **One figure.** The rosette is the loader and, on a card on show, the risk behind it, and its lines become the answer's check (below).
- **High risk looks like it.** The card, its swipe and its figure turn red, and a line says what will happen.
- **Every value you can change is a token.** It's a tinted, bold inline pill with a small chevron, as Shortcuts
  shows variables. A value that can't change has no chevron.
- **Few words.** Each thing is said once. What explains it waits behind `Info` (a tap on the i beside a heading) or in a
  row that opens (`More`), and a list with nothing in it is just its heading.
- **Everything moves, and settles.** Things slide, open and fold to where they're going. Nothing jumps or loops for
  attention.

## The mark and the figure — `Mark`, `Figure`, `Aura`, `Loading`

`Mark` is the logo: a plain check on a cobalt tile.

`Figure` is a rosette, two weaves of fine lines turning against each other as on a banknote, drawn on a canvas from a
`mood` (`Rosette` is a still drawing of it):

| Mood | What it does |
|---|---|
| `loading` | Draws itself, then breathes. `Loading` is this with a label, and `index.html` has a still simpler one for before the code arrives. |
| `thinking` | A swell goes round it. |
| `checking` | Its lines comb together and fan out again. |
| `waiting` | One long, slow breath: it's waiting for you. |
| `signing` | Small and quick. |
| `working` | Its lines set off outward, one after another. |
| `paused` | Grey, smooth and still. |
| `low` | Blue, small soft petals, barely turning. |
| `medium` | Blue, deeper petals. |
| `high`, `critical` | Red. The petals sharpen into thorns, it turns faster, and it trembles a little. |
| `allowed` | Its lines run together into a plain green check, faster as they close, and one clean stroke is left. |
| `always` | The same, into an endless loop. |
| `denied`, `expired` | It goes grey. Denied, it becomes a cross. |

Going from one answer to another, the finished mark first bursts back into its lines, and they run into the next one.

As a loader it's `Loading` for a page, a small `Figure` beside "Thinking…" in the chat, and `Spinner`, a tiny drawing
of it, inside buttons and on a swipe's knob.

`Aura` puts it behind a card on show, and only behind it, faint, so its petals or thorns just show past the edges. It never
crosses the card's own text. Below 640px there's no room beside the card, so a smaller one rises whole from behind its top
edge instead. It follows a swipe on every frame through a `feel` ref: thorns soften and it eases toward
green as you swipe to allow, and it shrinks as you swipe to deny. Once answered it draws in under the card and is gone,
while a small figure beside "Allowed" becomes the check. The figure is decorative: the same thing is always said in
words.

`figure-model.ts` has the figure's shapes and motion and draws nothing itself: `advance` moves a pose on, and `trace`
hands its lines to a pen. The canvas, the files in [`packages/assets`](../packages/assets) (SVG, Lottie, emoji, sound,
print) and [`packages/terminal`](../packages/terminal) all draw from it. Change it there, then run `pnpm registry` and
`pnpm assets`.

## A permission's seal — `PermissionSeal`, `Sealing`

Every permission has a seal, and every part of it says something:

| Part | Says |
|---|---|
| Colour and icon | The kind of action, as on its tile. |
| Petals or thorns | Everyday or high risk. |
| How many, and the engraving | Which exact action on which exact target. The same thing always has the same seal. |
| The ring | Uses left, cut into pieces up to twelve. A rule's is a chain, because it doesn't run out. |
| Filled, or only lines | Still good, or done with. Taken back, it has an X. |

It stands in for the action's tile, never beside it. It helps someone recognize a permission and proves nothing; the signature
does that. `Sealing` is the whole way there in one place: the question turns with the seal's own number of petals, its lines
become the check, the check bursts back into lines, and those settle as the seal's engraving, which fills in under them. `seal-model.ts` has the shapes and draws nothing.

A seal can also carry a proof that a camera reads, in the same lines: which permission it is, its issuer's fresh signature,
or the whole signed grant. `ProofSeal` draws it, `Proving` is `Sealing` for a proof, and `SealScanner` is the camera.
It's experimental, and [weave.md](weave.md) has the format, what can be restyled and what a camera needs left alone.

### A pattern of your own

An app can keep the motion and change the rest. `pattern` sets the lines and end icons, `colors` the colours:

```tsx
const heart = makeMark([points], { closed: true, fill: true, width: 0.05 });

<Figure
  mood={mood}
  pattern={{ lines: 7, petals: 6, shape: "straight", stroke: "dash", speed: { high: 2 }, marks: { allowed: heart } }}
  colors={{ calm: "var(--brand)", allow: "var(--brand)" }}
/>
```

| Option | What |
|---|---|
| `lines`, `petals` | How many. |
| `shape` | `petal`, `leaf`, `straight` (six petals make a hexagon) or `round`. |
| `depth`, `twist`, `squash`, `weight` | How deep petals are, how far lines turn against each other, height for width, thickness. 1 is okayed's. |
| `stroke` | `line`, `dash`, `dot` or `brush`. |
| `speed` | How fast it moves in each mood. |
| `marks` | An end icon for each mood. One for a risk shows while it asks. |

`makeMark` takes an icon's strokes as points round 0, 0, within 0.5 of it. With `fill`, a stroke inside
another is a hole. The lines share the strokes out, run into them, and burst out again before the next one. One solid
shape reads best. Keep a `pattern` outside the component, so it isn't made again on each render.
Outside a page, pass the same `pattern` to `poseOf`, `arriving`, `advance` and `trace`.

## Colour

All colours are OKLCH tokens, redefined under `.dark`. Only the logo and the money card's green are fixed.

| Token | Role |
|---|---|
| `--background`, `--card`, `--muted`, `--border` | Cool neutrals with a slight blue bias (hue 262–268). |
| `--primary` / `--seal` | Cobalt. The primary button, the figure at rest, focus rings. |
| `--allow` | Green: allowed. |
| `--ask` | Amber: asks you. |
| `--deny` | Red: blocked, refused, taken back, high risk. |
| `--danger` | Red to put white on, the same in both themes: a high-risk swipe, its badge, an armed Deny. |
| `--tile-<family>-from/to` | Gradient pairs for action tiles: `read` slate, `comment` sky, `merge` violet, `deploy` teal, `spend` coral, `policy` cobalt, `any` grey. |

Decision colours are semantic and never decorative. Tile colours mean only "what kind of action".

## Type

- **Onest** (variable), a sans serif, for everything you read. A page's title uses `okayed-display`: weight 650,
  tracking −0.035em.
- **JetBrains Mono** (variable) for ids, hashes, events and transcripts.
- Sizes: 15px chat text, 17px beside a card, 22px for its question, with Tailwind's scale elsewhere. Numbers that line
  up use `tabular-nums`.

## Shape

The base radius is 14px (`--radius`). Buttons, chips, badges and segmented controls are pills. Fields are
`rounded-xl`, tiles and steps `rounded-2xl`, and an approval card 26px. `shadow-sheet` lifts what asks for an answer,
`shadow-danger` does it in red, and everything else sits flat on a border.

## Motion

Two curves: `ease-smooth` settles, and `ease-spring` settles with a little give.

| | |
|---|---|
| `okayed-press` | What a finger presses gives a little and springs back: buttons, rule tiles, suggestions. |
| `Thumb` | The selected item's ground slides to the next one: tabs, segmented controls, the sidebar. |
| `Smooth` | A box follows its content's height, so a decided card folds instead of snapping. |
| `animate-view`, `okayed-stagger` | A page arriving, and a grid or stack arriving one item after another. |
| `animate-rise` | One thing arriving, such as a message or a card. |
| `okayed-reveal` | A home page section coming in as you scroll to it, where the browser supports it. |

In the chat and in Activity, a decided card stays two seconds (`useLinger`) so you see what it turned into.

`prefers-reduced-motion` turns all of it off. The figure then holds still and changes at once.

## Components

### Action tile — `ActionTile`

A rounded square with a gradient by family and a white icon (`lucide`). Sizes `sm` (28px), `md` (40px) and `lg`
(56px). An action looks the same everywhere: the merge tile in the chat, the library and the editor is one tile.

| Action | Icon | Family |
|---|---|---|
| `github.read` | book | read |
| `github.pr.comment` | message | comment |
| `github.pr.merge` | git merge | merge |
| `site.deploy` | rocket | deploy |
| `spend.money` | credit card | spend |
| a rule change | shield | policy |

### Posture — `PostureSlider`

One thick slider from Ask always, through Cautious, to Balanced, with the stop's name above it and one line below. The
knob follows the finger and settles on the nearest stop. The fill runs from blue to violet, and at the last stop a few
specks of light drift along it. It changes the rules when it's let go, not on the way, and
swaps only the presets' own untouched rules: rules a person wrote or changed stay at every stop, and the line above the
slider counts them. `posture-model.ts` is the plain logic. Give the move an Undo, as the Rules page does.

### Token — `Token`, `Choice`

An inline value. Without `onClick` it's static; with `interactive` or `onClick` it's a button with a chevron.
`Choice` wraps a token in a popover list: the editor's way of changing one word.

### Approval card — `ApprovalCard`

From top to bottom:

1. Where: the service's tile and name ("Sites", "GitHub", a pack's title), a red "High risk" badge when it is, and ⓘ, which says
   how the answer is signed and what Always covers.
2. The question, in plain words: "Allow **Assistant** to **deploy** example.com to production?" The agent is in
   one tone, the verb in another, and each exact target is underlined (`ApprovalQuestion`).
   At high risk the verb is red and a line under it says what will happen ("This goes live to everyone who visits
   example.com.").
3. The agent's reason, in grey, because it's their claim.
4. **Details**, a tap away: the scope chips (the commit, the use count, the time, the conditions), what was left out
   of the model's draft, Allow without a passkey, and Make a rule… (the rule editor, prefilled).
5. One decision: by default, swipe to decide (below). `flow`, `layout` and `actions` change how it looks and how it's
   made.
6. Decided, it folds to a line: what happened, with a small figure beside it that becomes the
   check, the loop or the cross (`Decided` with its own `mark`).

`aura` shows the figure behind the card. It's for cards on show: the home page, the Settings preview and the component
view. A card in use, in the chat or in Activity, goes without it.

A payment (`spend.money`) is a **money card** instead (`MoneyCard`): a deep green wallet card, the same in both
themes, with the amount big, what it's for, how it's paid, and **Swipe to pay** with **Not now** at the row's end. A
light sweeps across it once as it arrives. Decided, it folds to a small receipt that a tap opens again.

### Swipe to decide — `SwipeDecide`

Every approval's one gesture. The answer it names is a swipe right ("Swipe to allow", "Swipe to pay", "Swipe to
connect"). The other answer is never a plain swipe or a tap, so neither is ever given by accident. Press anywhere on the
track and the knob comes to your finger, so a swipe can start in the middle; a press alone, even at the far end, does nothing.

| | On a card with Always | One row (no Always) |
|---|---|---|
| **Allow** | swipe right past 85% of the track | swipe right the full length; the track grows over Not now as you go |
| **Always**, for how long | hold Always: its spans pop up as chips (1d, 30d, ∞); rest on one, slide up into the track and swipe right. Or tap Always and pick from the spans that replace the pills | — |
| **Deny** | press Deny and swipe left past 85%, straight away or after going up into the track, which turns red. Rest on a chip on the way to block requests like this for that long. Or tap Deny (it reads Cancel) and swipe left | press Not now and swipe left past 85%, or tap it and swipe left the full length |

A press and a swipe can be one movement: Deny and Not now don't wait for a hold, and a press a few pixels off a control is
on it. Allowing takes as long a swipe as ever, and Always still needs a rest on a chip.

A chip is picked only when the finger rests on it (180 ms); passing over one picks nothing, and the pick stays until
another is rested on. Lifted anywhere short of a swipe, nothing happens. A tapped Deny goes back to Allow after a few
seconds with nothing done. The track always says what a swipe will do: "Pause on a choice" while nothing is picked,
then "Swipe to allow for 30 days". With the keyboard, Enter on the track answers what it says, and the pills and
spans are buttons. `light` puts it on a dark card. `danger` makes the track that allows red, and Deny's dark. `onFeel` reports the swipe
as it moves. The rules are a pure, tested model (`swipe-model.ts`: `letGo`,
`chipsOf`, `holdMove`, `holdCommits`…) so other renderers can reuse them, [React Native included](#in-react-native).

| Callback | Means |
|---|---|
| `onApprove()` | Allow this one request (the passkey prompt follows). |
| `onApprovePlain()` | Allow it without a passkey. |
| `onDeny()` | Deny it. |
| `onAlwaysAllow(seconds)` / `onAlwaysAllow(null)` | Always, for that long or until removed: a rule, and this one allowed. |
| `onAlwaysAllow()` | Make a rule…: open the rule editor. |
| `onBlock(seconds)` / `onBlock(null)` | Held Deny, resting on a span: block requests like this for that long. |

`alwaysSpans` and `blockSpans` replace the chips: any list of `{ id, words, short?, icon?, says?, seconds }`.

### Buttons instead — `ApprovalActions`, `SlideToConfirm`, `HoldSlide`

For implementations that want buttons, `flow="tap"` or `flow="hold"` puts the classic decision area on the card:
**Allow once**, **Always allow…**, **Block…** and **Don't allow**, stacked (`layout="stack"`) or in one row
(`layout="row"`). `flow="hold"` makes Always allow… and Block… hold-and-slide buttons: hold, slide up a ladder of
durations (1 hour to always, `durations` to change it), then across. `SlideToConfirm` and `HoldSlide` are there on
their own too, and `actions` replaces the decision area entirely.

### Receipt — `ReceiptCard`

A ticket with a dashed tear line:

- its seal, what happened, and the agent
- how it was okayed: with a passkey, or by your rules
- the time, uses spent, the grant id, and an Active, Used, Expired or Taken back badge, with **Take back** while
  it's active

If you approved it yourself a moment ago, your check is seen becoming the seal.

Under a line that already names the action and how it was okayed, use `ReceiptMore` instead. It shows only what the line
doesn't: the rule that allowed it, the time, the uses spent and the id. Opening something never repeats what's on screen.

### Rule tile — `RuleTile`, `NewRuleTile`

A Shortcuts library tile: the family gradient, the action's icon as `Artwork` (larger than the tile, cut off at its top
left, in a darker shade of it), a decision pill (Allowed, Asks you, Blocked, Limit reached), a name and a one-line
summary. The last tile in the grid is a dashed "+ New rule".

### Rule editor — `RuleEditor`

A sheet with a stack of `Step`s joined by short connectors, each reading as part of one sentence:

> When **any agent** asks to **merge pull requests** in **adrianmross/okayed**, then **Allow** — only if
> **checks pass** · **30 times** · **for 2 weeks**

Below the steps are the plain-words rule and a live "Try it" from the same engine okayed runs. The editor takes
props and returns rules, so the web app saves to the server and the playground keeps them in memory. `title` and
`saveLabel` let it say more, as "Always allow" does with "Add rule and allow".

### Chat — `Conversation`, `Message`, `Tool`

AI Elements' structure:

- a conversation that sticks to the bottom
- user messages as cobalt bubbles, assistant messages as plain text
- each tool call as a collapsible row with its action tile and a status ("Waiting for you", "Done", "Not allowed")

A waiting approval card takes its tool call's place, and folds into the row once answered. What opens from a row sits under it.

### Approvals in chat, other looks

A request in the web app's chat can be the card, a line, a reply, or take the message box's place. Settings has one
choice for everyday requests (a line at first) and one for high risk and payments (the card at first). The choice is
kept on the device. A request that okayed cut something from, or that's for more than one use, is always the card.

In the smaller looks an everyday request is allowed with a tap, or a press that slides the way it points, as the
passkey is the second step. High risk and money are still swiped.

They're in `apps/web/src/components/approval-looks.tsx`, and not in the registry. `/design` shows each one live, and
compares what's left in the chat afterwards.

### Site header — `SiteHeader`, `Brand`

Every page outside the app has the same header (`@okayed/design/site`): the logo, then Demo, Playground and Design in one
order and size, with the page you're on in the foreground colour. The app uses `Brand` in its sidebar and its phone
header. The logo always goes to the home page.

## Writing

- Name things the way people do: "Merge PR #182 in okayed", not `github.pr.merge`. Ids appear only in transcripts and
  signed records.
- Use the app's words, and keep the IAM ones for the API and docs:

  | Say | Not |
  |---|---|
  | request | — |
  | Allow · Ask me · Block; Allowed · Asks you · Blocked | approve, go ahead, never, deny |
  | rule | policy, standing policy |
  | permission | grant |
  | limit, points | budget, risk |
  | Take back | revoke |
  | Presets | posture |

- Buttons say what happens: "Allow once", "Always allow…", "Don't allow", "Take back", "Stop everything", "Add rule".
- After an action, confirm in a few words ("Rule saved.", "Taken back."). Errors say what to do next ("Set up Face
  ID first", "The approval took too long; try again").
- Say plainly that actions are simulated, once per screen at most.

## Accessibility

- Every interactive token, tile and step is a real `button` with a visible focus ring (`--ring`).
- Decision colours always come with words ("Allowed", "Asks you"); colour is never the only signal.
- Every gesture has a keyboard path (Enter, arrows, Escape) and a screen-reader name that says what it will do; no
  answer is ever a single tap.
- Both themes are designed, and the theme follows the system (`followSystemTheme`).
- The chat is a `role="log"` region; toasts are announced.

## Install from the registry

With the [shadcn CLI](https://ui.shadcn.com/docs/registry/github), straight from this repository:

```bash
npx shadcn@latest add adrianmross/okayed/approval-card
npx shadcn@latest list adrianmross/okayed
```

It works in apps on Radix and on Base UI. okayed's own pieces land in `components/okayed/`, and the engine they use in
`lib/okayed/engine/`. They keep your colours, fonts and radius. For okayed's look too, add `okayed-theme`; for
everything, `okayed`.

The CLI reads `registry.json` and `registry/`, which are built from this package. After changing a component, the engine
or the theme, run `pnpm registry` and commit what it writes; a test fails if you forget.

Each deployment also serves the same items at `/r/`, for an app that installs from your own okayed:
`npx shadcn add https://your-okayed.example/r/approval-card.json`.

| Item | What |
|---|---|
| `okayed-tokens` | The colours, tile gradients and animations okayed's components add to your CSS. |
| `okayed-theme` | okayed's whole look: neutrals, accent, radius and fonts. It replaces your theme's. |
| `okayed-engine` | The policy engine, pure TypeScript. |
| `okayed-primitives` | Action tiles, avatars, tokens, the seal, verdict pills, steps. |
| `swipe-decide` | Swipe to decide. |
| `swipe-model`, `figure-model` | The rules of the swipe and of the rosette, with nothing drawn: no React, no dependencies. |
| `figure` | The living rosette, its loader and the okayed mark. |
| `permission-seal` | A permission's own seal, and the figure becoming it. |
| `proof-seal`, `okayed-weave` | A seal with a proof in its lines, the camera that reads it, and the code itself with nothing drawn. Experimental. |
| `money-card`, `done-mark` | The payment card, and a small decided mark. |
| `slide-to-confirm`, `hold-slide`, `approval-actions` | The button flows and their gestures. |
| `approval-card`, `receipt-card`, `rule-tile`, `rule-editor` | The components, each with the shadcn pieces it needs. |
| `confirmation` | The approval card for AI SDK tool approvals (below). |
| `approval-card-swipe`, `approval-card-pay`, `approval-card-row`, `approval-card-hold` | Examples of each configuration, in `components/okayed/examples/`, to start from. |

The web app's `/design` page shows every configuration live, with the calls each decision makes and the
command that installs it.

### In React Native

The components are for the web. In a React Native app, install the rules and draw your own control:

```bash
npx shadcn@latest add adrianmross/okayed/swipe-model adrianmross/okayed/figure-model
```

Every function in them is a worklet, so with [Reanimated](https://docs.swmansion.com/react-native-reanimated/) a gesture can
call `letGo` or `holdMove` on the UI thread. Your control keeps its own look and haptics. For the rosette, `trace` calls
your pen for every point, up to a few thousand a frame, so draw with OpenGL or Skia, or pass fewer `lines` and `points`.
Mark the pen's own functions `"worklet"` too if they run there.

When you change either file, start each function with `"worklet"` and define it above the ones that use it: on the UI
thread a function can't see what comes later, or anything from the file in a parameter's default. A test checks this.

## With the AI SDK

```bash
npx shadcn@latest add adrianmross/okayed/confirmation
```

It lands on `components/ai-elements/confirmation.tsx`, with the exports and props of AI Elements' Confirmation. If you
have that file, the CLI asks before replacing it, and the code that uses it stays as it is.

It adds `ConfirmationCard`, which draws the whole card from a tool's message part:

```tsx
const { messages, addToolApprovalResponse } = useChat({
  sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
});

<ConfirmationCard part={part} onRespond={addToolApprovalResponse} />
```

That asks in the tool's name and shows its exact input. To ask in better words:

```tsx
<ConfirmationCard
  part={part}
  onRespond={addToolApprovalResponse}
  words={{ verb: "delete", target: part.input.path }}
  service="Files"
  risk="high"
/>
```

- The reason your server gives for asking is shown under the question.
- Nothing is shown while your server's own policy is answering.
- The card only asks. Your server decides what the answer allows, so check it there: the AI SDK can
  [sign its approvals](https://ai-sdk.dev/docs/agents/tool-approvals), or the tool can ask okayed for a permission.

## Adding a shadcn component

The registry (`ui.shadcn.com`) may be unreachable from some build environments. In that case, copy the component
from `raw.githubusercontent.com/shadcn-ui/ui/main/apps/v4/registry/new-york-v4/ui/<name>.tsx` into `src/ui/`, then
point its `@/registry/new-york-v4/ui/*` imports at `./*`. With the registry reachable, `npx shadcn add <name>` from
`apps/web` works too (`components.json` points at this package).
