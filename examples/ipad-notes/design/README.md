# Seeing how Notes should look

## The iOS 27 prototype (current)

`design/prototype/Notes.swift` is the design prototype for iOS and iPadOS 27 (Liquid Glass). It is a real iOS app,
built only from system components (`NavigationSplitView`, `List`, `searchable`, toolbars, `Menu`, alerts, a sheet,
`ContentUnavailableView`), so the glass bars, floating buttons, bottom search and sheets are the OS's own, not
imitations. Its engine (rules, limits, sample notes, agent operations) is the requirements' macOS prototype's, copied
unchanged, so wording and behaviour match the stories.

```sh
bun run prototype              # build, install on iOS 27.2 simulators, screenshot every state, light and dark
bun run prototype note move    # only these states
open design/out/ios
```

Needs Xcode with an iOS 27 simulator. It boots an iPad Pro 11-inch (M5) and an iPhone 17, then shuts those two down
again. States and launch keys are listed in `shots.sh`; the key tokens are documented at the top of `Notes.swift`.
It runs by hand with `xcrun simctl launch <device> design.notes.prototype --keys 'many,select:1'`.

The macOS prototype in `neoc/apps/notes/requirements` is untouched. It still draws the iOS 18.2 look and holds the
143-check self-test, which the iOS file does not repeat. Not covered: Dynamic Type, VoiceOver, hardware keyboards,
real devices. The web app below follows this prototype's look, not the macOS one's.

## The older macOS prototype (iOS 18.2 look)

Notes is built to the product requirements in `neoc/apps/notes/requirements` (designs/002-notes-window.md). That
folder holds a Swift prototype that renders every screen of the design, so "how it should look" is a set of images
you can regenerate and compare against, not a description.

```sh
bun run design      # reference renders + web screenshots + the comparison page, in one go
open design/out/compare.html
```

Or one step at a time:

| Script | Does |
| --- | --- |
| `bun run reference` | Compiles `prototype/Notes.swift` and renders every state in `states.ts` with its own `--render`, light and dark. Needs macOS and the Swift toolchain. Output: `out/reference/`. |
| `bun run screens [filter…]` | Screenshots the deployed web app in every state, at the same size and 2x scale, through your installed Google Chrome. Optional name filters (`bun run screens window iphone`). Output: `out/screens/`. |
| `bun run compare` | Builds `out/compare.html`: each screen, reference beside web, light and dark. |

`NOTES_REQUIREMENTS=/path/to/requirements` points `reference` at another copy of the requirements; `NOTES_URL`
points `screens` at another deployment (default `http://127.0.0.1:8787/apps/ipad-notes/`). Deploy first with
`bun run deploy ipad-notes`.

## How the two sides draw the same state

`states.ts` lists the screens (name, size, `keys`). `keys` is the Swift prototype's `--keys` script, for example
`many,view:Work,select:3` or `many,view:deleted,select:9,alert:forever`. The web app understands the same tokens:

```
http://127.0.0.1:8787/apps/ipad-notes/?demo=1&keys=many,select:1
```

`?demo=1` makes the app run offline on the prototype's sample notes with the prototype's fixed clock (9 June 2026,
10:30 UTC, en-GB), which is what makes the screenshots repeatable. Without it the app talks to its API and shows your
own notes. To add a screen, add a line to `states.ts`; both renderers pick it up.

## What is and isn't the same

Structure, content, wording and behaviour match; styling deliberately does not. The prototype is SwiftUI drawing the
iOS 18.2 look (flat translucent bars, no glass). The web app is Framework7 v9 following Apple's current design
language, so it is Liquid Glass: floating glass sidebar, glass navigation controls, capsule buttons, rounded content
cards. Per the HIG, glass is only the navigation/controls layer; note rows and text stay solid. Expect every image
pair to differ in chrome, radii and materials. The requirements pack would need a Liquid Glass update (and a new
prototype render) before pixel comparison means anything again. Other differences:

- **Framework7 v9, not v8.** v9's iOS theme is iOS 26 Liquid Glass. Back is the standard symbol with no text, and
  search has no Cancel text, as in the HIG.
- **One column.** The prototype's stack starts on Folders. Here Folders is Framework7's floating left panel, opened
  from the sidebar button, so the first screen is the list. Every function is still available at every width.
- **Swipe actions** (pin, delete) on list rows are Framework7's Swipeout, an addition the design doesn't draw.
- **No ⌘N**, which browsers reserve.
- The prototype's stand-in text fields, and its fixed clock, are the only places the renders aren't live.

Not covered by the images: live typing, autosave timing, VoiceOver and real devices. `design/out/` is not committed.
