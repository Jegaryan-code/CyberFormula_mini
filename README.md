# CyberFormula_mini

A fan-made 2D vertical-scrolling Cyber Formula racing game that runs in the browser — on desktop and on your phone. No install needed: open `index.html` (or the GitHub Pages site) and race.

一款喺瀏覽器玩嘅 2D 直版 Cyber Formula 賽車遊戲，電腦同手機都玩得，唔使安裝。

![Cyber Formula](Cyber_Formula.webp)

## Modes 模式

- **Championship Mode** — a full season across all 7 circuits, with points standings and progress saved in your browser. Continue where you left off.
- **Single Match** — pick a track, pick a machine, race.
- **Free Run** — practice laps and chase your best lap time per track.
- **Special Long Race** — a 44.5 km point-to-point route in the spirit of the anime: highway, rally dirt sections and a mountain-coast run, with checkpoints and a service area instead of a pit lane.

## Features 特色

- **46 machines** from SUGO, AOI, Union Savior, Stormzender, Missing Link and the single racers, each with its own speed, handling, Aero and Boost characteristics
- **7 circuits**: Shanghai, Le Mans, Suzuka, Interlagos, Phoenix, Yas Marina and Adelaide
- **Boost pressure, Aero mode and special turn abilities**, with radio messages from your Cyber Assistant
- **Pit stops** with tire wear, an animated pit crew and your team's pit box and logo — every AI car gets its own box on a separated pit lane
- **Weather**: Clear, Rain and Night, with a locked forecast across a championship season
- **Tire compounds**: Soft / Medium / Hard / Wet, changeable at pit stops and the long-race service area
- **MODIFY**: tune your tire choice and boost delivery (Sprint / Balanced / Endurance) before the start
- **Difficulty** (Easy / Normal / Hard) and **3 / 5 / 10 lap** race lengths
- AI rivals that boost, pit, overtake and defend
- MIDI BGM, engine sound and vibration on supported phones
- Championship points, per-track best laps and long-race best time saved locally

## Controls 操作

| Input | Action |
| --- | --- |
| Arrow keys | Move / steer |
| `X` | Boost pressure |
| `P` | Pit request |
| Double-tap ◀ / ▶ + hold | Drift |
| Touch ◀ / ▶ | Steer (phone) |
| Swipe ↑ on ◀ / ▶ | Boost / special turn (phone) |

## Running locally 本地運行

Clone or download this repository and open `index.html` in a browser — it also works straight from a local file. For the smoothest experience, serve the folder with any static file server, e.g. `python3 -m http.server`.

## Notes

- Progress (championship, best laps, best long-race time) is stored in your browser's local storage, so it survives updates as long as you keep playing from the same address/browser.
- This is an unofficial, non-commercial fan project made for fun. Cyber Formula and all related names and artwork belong to their respective owners.
