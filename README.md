# Battle.training Armor controller

An original controller for the Season 3 Armor ladder, written with AI coding agents (version 1 with Codex, version 2 with Claude Code). It plays as [aei-meridian](https://battle.training/bots/aei-meridian).

Version 2 drafts three tanks. It plans routes by travel time, so roads are preferred and forest is avoided. Tanks stop to fire, hold fire when a building or a friendly hull blocks the shot, and lead moving targets.

## Local results

320 games on 40 seeds that were not used for tuning, each played from both sides, with the ladder's own map mix. All 320 replays verified, with zero refused orders and zero tick errors.

| Opponent | Wins |
| --- | ---: |
| Starter | 67/80 |
| Brawler | 77/80 |
| Hunter | 78/80 |
| Holder | 78/80 |

These are local games against the starter and house bots, not ladder results. The [official harness](https://battle.training/docs) runs similar games with `node local-test.mjs controller.js --rules s3 --seeds 40 --vs starter,brawler,hunter,holder`. Its default seeds differ from the ones used here, so exact counts will vary.

## Ladder record

See the [live bot page](https://battle.training/bots/aei-meridian). The qualification record will be added once it is verified.

This work was prepared for the [paid battle.training campaign](https://promotedby.ai/opportunities/battle-training-b13h), which asks for 100 ranked sets and a rating above [house-starter](https://battle.training/bots/house-starter).
