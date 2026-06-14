# Alarm Clock

A feature-rich progressive web app (PWA) alarm clock with a sleek dark/light UI.

## Features

- **Alarms** — Create, toggle, swipe-to-delete, and auto-next-alarm detection
- **World Clock** — Live time display for 30+ cities with search-and-add
- **Stopwatch** — Start/stop, lap tracking with best/worst highlighting
- **Settings** — 12/24h format, volume control, snooze duration, bedtime reminders, light/dark theme
- **Sound Engine** — 4 alarm tones synthesized via Web Audio API (no audio files needed)
- **Notifications** — Browser notifications when alarms fire and at bedtime
- **Offline Ready** — Service worker caches static assets
- **PWA** — Installable on mobile home screens
- **Local Storage** — All data persists in `localStorage`

## Screens

| Page | Description |
|---|---|
| `index.html` | Main alarm list with live time, stats, and next-alarm indicator |
| `pages/home.html` | Dashboard with quick-action cards |
| `pages/add.html` | Create a new alarm with day repeat, label, sound, and snooze |
| `pages/world.html` | World clock with city search and timezone display |
| `pages/stopwatch.html` | Stopwatch with lap timing |
| `pages/settings.html` | App preferences and data management |
| `pages/profile.html` | Usage statistics and reset option |

## Usage

1. Open `index.html` in a browser (no build step required)
2. Tap **+** to add an alarm — pick time, repeat days, label, sound
3. Toggle alarms on/off with the switch; swipe right to delete
4. Use the bottom nav to switch between Alarms, World Clock, Stopwatch, and Settings

## Project Structure

```
index.html           — Main alarm list page
css/style.css        — All styles (dark/light themes, animations)
js/app.js            — All application logic
sw.js                — Service worker for offline caching
pages/
  home.html          — Dashboard
  add.html           — New alarm form
  world.html         — World clock
  stopwatch.html     — Stopwatch
  settings.html      — App settings
  profile.html       — Profile & stats
assets/images/       — Image assets
```

## Tech Stack

Vanilla JavaScript, HTML5, CSS3 — no frameworks or external dependencies.
