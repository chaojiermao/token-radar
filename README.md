# Token Radar

[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/chaojiermao/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/chaojiermao/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A radar for protocols that record no token yet: it ranks them by what a token would be worth if the protocol's record stayed as it is, and shows how to farm each one.

## How it prices a token that does not exist yet

The model is calibrated on the snapshot itself. Protocols that **do** record a token are the calibration set: for each of them, market cap / TVL is an observed multiple of what the market pays per dollar of TVL. The radar takes the **median multiple per category** (Lending, Dexs, RWA, …) and falls back to the **global median** where a category has fewer than three tokened peers. The full calibration table is printed on the dashboard's Methodology view.

A tokenless protocol's implied value is then:

> **implied value = TVL × category multiple × momentum × maturity × reach**

- **Momentum** — the protocol's 7-day TVL change, clamped to ×0.70–×1.40, so one wild week cannot decide a rank.
- **Maturity** — the longer a protocol has run with no token, the larger its tokenless track record, worth up to ×1.15.
- **Reach** — each extra chain adds ×1.02, capped at ×1.10.

No protocol name is ever special-cased: the same code scores every row. The board covers all 40 protocols on the snapshot's watchlist, plus the largest tokenless protocols below its floor. Protocols whose token already trades are never ranked; they are shown at their market values as the calibration set.

## What the dashboard shows

- **Board** — the ranked table, sortable by rank, TVL, 7-day change and tokenless age, filterable by category, chain, TVL band and watchlist-only, with a model-confidence note per row.
- **Detail view** — click any row: the protocol's snapshot figures, the model's factor breakdown with the actual numbers for that protocol, and its farm plan.
- **Methodology** — the calibration and the factors in plain language, with the full per-category multiples table.
- **Calibration set** — the tokened protocols that priced the model, at their market values.

Each farm plan is generated from the protocol's own record — its category, its chains, its TVL and its age — with concrete steps, a cost in dollars and gas, and a time commitment. An implied value is the entry's own claim about what a token would be worth if the protocol's record stayed as it is; it does not predict whether or when a token is issued.

## Running it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Reads the sealed snapshot, writes `board.json`, `data.js`, `dashboard/` and `screenshots/` to the output directory, and writes `dossier.json` with the vendored make.fun library. Node 22, standard library only.
