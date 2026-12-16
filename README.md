# Trick Taking Trainer

Browser-based training tool for trick-taking card games, focused on card counting and void tracking.

Live site: https://gsingh93.github.io/trick-taking-trainer/

## Development
Use Node.js 22.13+ or 24 LTS and npm.

```sh
npm ci
npm run dev
```

## Checks

Vitest covers the engine and the mounted React app with controlled timers.

```sh
npm run lint
npm test
npm run test:coverage
npm run build
npm run preview
```

Production preview uses the same `/trick-taking-trainer/` path as GitHub Pages.

## Replaying a hand

- **Reset hand** keeps the seed, opening seat, mode and rules. Once anyone bids or plays, trump changes apply to the next **New hand**.
- Shared links restore the deal without changing saved preferences. A trick shared during the scoring delay is scored once on load.
- Debug snapshots need enough history to reconstruct the deal. Older snapshots that omit completed tricks cannot be resumed.

## Project structure

- `src/engine/session.ts` manages bidding, play, scoring, prompts and completion.
- `src/engine/validateDeal.ts` checks shared links and debug snapshots by replaying the deal.
- `src/state/useGameTimers.ts` schedules AI actions and scoring.
- `src/App.tsx` connects the session to settings, history and training controls.

## Notes
- This is a trainer, not a competitive AI game.
- Game rules are intentionally generic and designed for extensibility.
