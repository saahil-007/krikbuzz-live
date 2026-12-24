# Krikbuzz Live: Design, "Night Match"

## 1. The idea

A floodlit ground after dark: a deep pitch-green night, huge condensed lettering, one mint light. The landing component sets this language and the whole app follows it.

The signature stays the **hand-hung scorebox**, rebuilt for night: numbers are solid plates that unhook and drop. The page is loud in one place (type on the hero, the score in the match) and quiet everywhere else.

**Never:** light mode, a second accent hue for decoration, glassmorphism, neon glows on controls, rows of identical rounded cards, confetti, AI sparkle icons, emoji as icons, shimmer skeletons, count-up numbers.

## 2. Tokens (dark only)

| Token | Value | Use |
| --- | --- | --- |
| `--night` | `#101612` | Page background |
| `--turf` | `#161F1A` | Raised surfaces, board, sheets, the soft radial glow |
| `--line` | `#3A433D` | Hairlines, outlined buttons |
| `--chalk` | `#F3F4F6` | Primary text, first half of headlines, plate faces |
| `--mint` | `#B9E4D1` | Second half of headlines, primary action, live state, boundaries |
| `--mist` | `#A9B3AD` | Secondary text |
| `--leather` | `#F0787F` | Wickets and errors only |
| `--on-light` | `#101612` | Text on mint and chalk |

`--leather` is the one functional exception to the single accent. Check every text pair for WCAG AA.

## 3. Type

| Role | Face | Setting |
| --- | --- | --- |
| Display, team names, score numerals | Barlow Condensed 800 | Uppercase, line height 0.9, tabular or fixed-width digits |
| Body and controls | DM Sans 400 and 700 | Sentence case |
| Hindi chat fallback | Noto Sans Devanagari | |

These faces are matched by eye from the screenshot. If the component's code names different ones, use the component's.

- Hero: `clamp(64px, 23vw, 160px)`.
- Screen titles: 44 px. Section titles: 28 px. Body: 16 px. Secondary: 14 px.
- Commentary is DM Sans 16 px. No handwriting face.

## 4. Shape and depth

- Corners: 3 px on buttons and plates, 0 on sections. No pills.
- Flat surfaces separated by 1 px `--line`. No card shadows.
- One faint radial glow of `--turf` off the right edge of the hero, like a distant floodlight. Nowhere else.

| Button | Style | Size |
| --- | --- | --- |
| Primary | Mint fill, dark bold text, trailing arrow | 60 px tall on hero, 48 px in app |
| Secondary | Transparent, 1 px `--line`, chalk text, leading icon | Same |

## 5. Landing page

```
┌──────────────────────────────┐
│          FEEL THE            │  chalk
│           GAME.              │
│          LIVE THE            │  mint
│          MOMENT.             │
│                              │
│  Every delivery has a story. │  mist, centred
│                              │
│    [ Explore cricket  → ]    │
│    [ ▷ Discover experience ] │
├──────────────────────────────┤
│  live scorebox for demo      │
│  this over  (·)(4)(+)(1)     │
└──────────────────────────────┘
```

- Keep the component's headline, subtext, centred alignment and two buttons as they are.
- **Explore cricket** goes to `/matches`. **Discover experience** scrolls to the live scorebox.
- Below the hero: the live `demo` scorebox, then the next-over prediction, then the last three lines of commentary. Login is asked only when the visitor acts.
- **Fix in the screenshot:** both buttons are cut off at the left edge. Stack them inside 24 px side padding, centred, with equal width up to 320 px. Test at 320 px.
- From 900 px: headline and buttons stay centred, the scorebox sits below at a maximum of 720 px.

## 6. Match centre

```
┌──────────────────────────────┐
│ MARINERS              KITES  │
│ 142/3                        │  Barlow Condensed, 88 px plates
│ 16.3 overs     Run rate 8.60 │
│ (·)(4)(+)(1)( )( )           │
│ Rane* 54 (31)     Dutt 2/28  │
└──────────────────────────────┘
  Feed   Predict   Table   Stands
  ────   (mint underline)
                        [ Ask the match ]
```

The board is `--turf` and stays pinned, collapsing to a 56 px strip on scroll. From 900 px, board and feed sit left; Predict, Table and Stands sit right. Text in the app is left aligned; centring belongs to the landing page only.

## 7. Ball marks: real scorebook notation

| Delivery | Mark | Treatment |
| --- | --- | --- |
| Dot | dot | outline |
| 1, 2, 3 | numeral | outline |
| Four | 4 | mint fill |
| Six | 6 | mint fill, slightly larger |
| Wicket | W | leather fill |
| Wide | cross (+) | with runs beside it |
| No-ball | circled numeral | |
| Bye | upward triangle with numeral | |
| Leg bye | downward triangle with numeral | |

Include a "Read the marks" key. Every mark has a spoken label such as "Over 7, ball 3, four runs."

## 8. Motion

| Event | Motion | Time |
| --- | --- | --- |
| Digit changes | Old plate drops, new plate swings on | 320 ms |
| New ball | Mark hangs on the next hook | 220 ms |
| Over ends | Six marks slide off into the feed | 400 ms |
| Four or six | The word FOUR or SIX fills the board in mint, then clears | 700 ms |
| Wicket | Board knocks 3 px, WICKET in leather | 700 ms |

Only changed digits move. If balls outrun animation, jump to the latest state. With reduced motion, swap instantly. Sound is off by default.

## 9. Connection states: the shutter

| State | What the fan sees |
| --- | --- |
| Live | Mint dot and "Live" |
| Reconnecting | A shutter lowers over the top edge: "Connection lost. Last ball 12.4." Score stays readable |
| Catching up | "Hanging 7 missed balls", marks rehang in order within 1.5 s, shutter lifts |
| Offline | "Showing the score as of 8:42 pm" |

## 10. Feature surfaces

- **Predict:** three large slots (0 to 5, 6 to 10, 11 or more). Name the over and when it locks. Result: "You called 6 to 10. It went for 8. +10."
- **Table:** rank, name, points in plain rows. Your row is pinned if off screen.
- **Stands:** dense rows, bold names, no bubbles. Blocked: "Not posted: that reads as abuse. Edit and try again." Limited: "You can post again in 6 s."
- **Ask the match:** bottom sheet with suggested questions. Answers carry "From this match's data, as of 16.3."
- **Innings summary:** three highlights separated by hairlines.

## 11. Empty and error states

| Case | Copy |
| --- | --- |
| Feed | "First ball coming up." |
| Table | "No calls yet. Be first." |
| Chat | "The stands are quiet. Say something." |
| Error | "Couldn't load the feed." with a Try again button |

## 12. Accessibility and checks

- Board text equivalent: "Mariners 142 for 3 after 16.3 overs."
- One polite live region for over ends, wickets and boundaries, with a mute control.
- ARIA tabs with arrow keys, 44 px touch targets, 2 px chalk focus ring with 2 px offset.
- Shape and text carry meaning as well as colour.
- Check 320, 390, 768 and 1280 px before calling a screen done.

## 13. Build notes

Components: `Hero` (the supplied one), `Scorebox`, `PlateDigit`, `OverRail`, `BallMark`, `Shutter`, `PredictSlots`, `StandsList`, `AskSheet`. All teams and players are fictional.
