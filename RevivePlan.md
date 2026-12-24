# Paying to come back

When you die you can pay coins to come back and carry on with the same run.

| Comeback in the same world | 1st | 2nd | 3rd | 4th | 5th |
|---|---|---|---|---|---|
| Coins | 50 | 100 | 200 | 400 | 800 |

The first price and the doubling are in `ReviveConfig` (`src/gameplay/revive/Revive.ts`).

## Rules
- **Alone:** the game stands still while you choose "Come back" or "End run". Without enough coins
  the run is over at once, and the game-over screen says what coming back would have cost.
- **Co-op:** the same price, counted per player. Nobody comes back for free: without enough coins you
  stay down or leave the match. The match goes on for the others while you choose.
- **Battle:** one life, no comebacks.
- You come back on foot, 70–160 m away, with full health and 12 s of safety. You keep your kills,
  nights, XP and weapons; the car stays where it was.
- A new world (alone: a new run; co-op: a new room) starts at 50 again.

## Paying
Coins of this run that aren't banked go first (dying would lose them anyway), the rest comes from the bank.

## No way round the price
- The count is kept per world in the progress file (`Progress.worlds`), not in the run's save, so
  loading an older save doesn't lower it.
- Alone, the save is taken away when you die and put back when you pay. Closing the page on the
  "You died" screen ends the run.
- In co-op "dead" is remembered too: reload, or leave and come back, and you're still down.
- A saved co-op world opened in another room brings its price along.

## Not done
- Watching a friend while you're down (you see the place where you died).
- A friend paying for you.
