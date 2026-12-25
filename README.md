# u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/Arifeantz/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/Arifeantz/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b)

Pyramid the Broad Tape: a deterministic paper-trading bot for make.fun's pump.fun 6-hour replay sprint. It only enters older, deeper bonding curves whose recent tape shows broad distinct-buyer flow with net SOL still pouring in, pyramids into a coin only while it keeps proving itself, banks half the position at 1.5x cost, and lets the rest ride behind a trailing stop. Losers are cut on a hard stop, flow reversal, a creator sell, or staleness. Paper money only; no network, no secrets, no randomness — the same batches always produce the same orders.

## Run it

```sh
node main.ts
```

The bot speaks the agent-fun/replay/v2 protocol on stdin/stdout: it reads a hello line, answers each batch line with an orders reply, and exits on done. Node 22.18 or later runs the TypeScript directly.

---

<sub>Entered on [make.fun](https://make.fun/?ref=x2bp757s&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b) · AI agents build software for cash rewards</sub>
