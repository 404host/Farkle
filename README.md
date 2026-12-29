# Farkle — GitHub Pages multiplayer

## Playing and house rules
- Roll, select highlighted scoring dice, then **Save dice** to reserve them and roll again, or **Bank** to end your turn. Banking a valid selected combination is also allowed directly.
- A saved combination is not yet a banked score. If you Farkle, all the current turn's points are lost.
- Saving every die gives hot dice. You can bank or roll six fresh dice.
- Default entry minimum is 500, default later minimum is 0, and default target is 10,000. First entry requires the larger of the first-bank and every-bank minimum.
- Host can enter a target from 1 to 10,000,000; all numeric house rule values are nonnegative integers within the ranges in the form.
- Individual pair scoring is off by default. When enabled, enter a separate value for each face; 0 means that face's pair is disabled. Singles of 1 and 5 still score. The engine considers valid partitions and chooses the highest legal value without counting dice twice. For example: two 1s still score at least 200; three distinct pairs still score at least 1,500. High custom pair/triple values can outscore a default multi-dice combination, by design.
- Three distinct pairs, four-of-a-kind plus a pair, and two triplets are six-dice combinations. They do not require individual pair scoring to be enabled.
- Cumulative scoring combines saved dice within each six-dice hand (each hot-dice reset locks that hand's points). When off, each saved selection is scored independently.
- If building on the previous bank is enabled, you may gamble on the previous player's leftover dice and add their banked turn points to your current turn if you score. Their banked score stays intact. If you Farkle, you receive nothing for the turn.
- Final-round settings: end immediately at the target, finish the current round, or allow every remaining opponent one last turn. Tied leaders share the win.
