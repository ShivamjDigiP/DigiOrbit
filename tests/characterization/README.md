# Characterization tests (DigiOrbit Stage 0 safety net)

These tests record what the app shows today, so a refactor can prove it changed nothing by accident.

## Two baselines

| | Real data | Synthetic team |
|---|---|---|
| What it checks | Every CXO screen API (overview, people, each person, projects, each project, repos, integrations) for every period, plus every CXO chat tool and the AI-summary inputs | The analytics functions on the generated test team |
| Where it lives | **Outside the repo**, in `~/.digiorbit-baseline/` (override with `DIGIORBIT_BASELINE_DIR`), because it holds real names | `tests/__snapshots__/characterization.synthetic.json` (committed) |
| Runs on CI | No. It is skipped when there is no frozen copy | Yes |

## Commands

```bash
npm run baseline:freeze   # copy data/platform.db to ~/.digiorbit-baseline and clear the old baseline
npm run test:baseline     # first run records baseline.json; later runs compare against it
npm run baseline:accept   # the differences from the last run were intended: make them the new baseline
npx vitest run tests/characterization.test.ts -u   # accept intended changes to the synthetic snapshot
```

The time is frozen at the moment of `freeze`, so "the last 30 days" means the same window every run.

## When a run fails

The failure lists the first differing paths, such as `screen/overview?days=30/cards/0/person/name`. The full new output is in `~/.digiorbit-baseline/actual.json`.

- **Unintended change:** fix the code.
- **Intended change** (for example a Stage 0 rule fix that removes a field or reorders people alphabetically): say so in the commit message, then run `npm run baseline:accept`.
