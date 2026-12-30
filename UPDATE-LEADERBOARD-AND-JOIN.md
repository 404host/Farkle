# Farkle — leaderboard, late entry and alert improvements

This incremental patch is for the previously installed and playtested combined-kick update. It contains every change requested since that patch.

## Changes

- The points-at-risk warning appears only when the player has two consecutive Farkles and the optional third-Farkle deduction is enabled.
- An opening-roll Farkle is labeled "Instant farkle!" in Recent turns.
- Banked scores cannot become negative. The third-Farkle deduction is limited to the player's banked score; notices and history show the actual deduction.
- A normal online first-roll timeout is now 15 seconds, with a five-second countdown. The manual-away timeout stays at eight seconds.
- The turn chime uses a reusable preloaded WAV with Web Audio fallback and authoritative turn state in a background tab. It is suppressed for players marked away. Browser sound permissions, mute, suspension or OS settings can still prevent playback.
- Spectators can stay watching/chatting or click Join game next to their own name. They start at zero points with no previous-turn credits and enter at the end of the rotation. If final turns are underway, the entrant receives one regular final turn. A finished match cannot be joined.
- Leaderboard in the room header shows match wins by display name (case-insensitive), including current members with zero wins. Wins persist across rematches and reconnects within that room; ties award one win per distinct winning name. Only matches completed after installing this patch count. If a finished-game result is recalculated by a host kick, its recorded win is adjusted accordingly. A restarted unfinished match does not award wins. The leaderboard expires with the room.

## Apply the patch

1. Open the Farkle repository in its existing GitHub Codespace. In the terminal, ensure the working directory is the repository root and check for unrelated modifications:

   ```bash
   git status
   git pull --rebase origin main
   ```

   If tracked files are already modified, stop and check those changes before overwriting. Untracked old ZIP files can be left alone. Do not force-push.

2. Upload the ZIP into the repository root (beside index.html) using the Codespaces Explorer. Then run:

   ```bash
   unzip -o farkle-leaderboard-update.zip
   npm test
   ```

   Expected: 101 tests pass, 0 fail.

3. **No Firebase changes are required.** The ZIP deliberately excludes firebase-config.js, database.rules.json, the cleanup script and the GitHub Actions workflow. Keep your current Firebase configuration and published rules.

4. Commit only the changed files, not the ZIP:

   ```bash
   git add app.js game.js multiplayer.js index.html style.css ui-helpers.js turn-sound.js turn-chime.wav tests/game.test.js tests/multiplayer.test.js tests/timeout.test.js tests/turn-alerts.test.js tests/late-join-leaderboard.test.js UPDATE-LEADERBOARD-AND-JOIN.md
   git commit -m "Add room leaderboard, late spectator entry and gameplay fixes"
   git push origin main
   ```

   If the push is rejected because the remote advanced, run git pull --rebase origin main, resolve any conflicts, and retry git push origin main.

5. Wait for the GitHub Pages deployment to finish. Everyone should hard-refresh the published site (Ctrl+Shift+R on Windows/Linux, Cmd+Shift+R on macOS), especially the host. Start a fresh match or create a new room for testing, since existing active games may contain deadlines from the previous release.

## Quick playtest

- Normal inactive player: countdown begins after 10 seconds, skip at 15 seconds; away player still skips in 8 seconds.
- With a third-Farkle penalty greater than a player's score, confirm the warning shows the capped loss, score becomes zero rather than negative, and the history shows the actual loss. On a first-roll failure check Instant farkle!; the warning is not shown for normal unbanked points when the streak is below two.
- In another browser profile join an active room. Watch and chat, then click Join game. Confirm the new player appears in the scoreboard with zero points, cannot roll out of turn, and takes their place in the rotation.
- Complete a game, open Leaderboard, rematch and complete another. Wins should accumulate in the same room.
- With sound enabled and after clicking the game page, switch tabs and wait for your turn; confirm a turn cue plays. Mark yourself away and confirm that cue is suppressed. Browser autoplay/mute and sleeping tabs can still limit background audio.

## Verification

The full automated suite passes 101 tests, including host-authorized spectator entry, final-round/catch-up entry, score floor, warning and history, inactivity deadlines, sound eligibility, room leaderboard accumulation, the prior rules, kick, chat and cleanup. The ZIP was tested by installing it over the previous release locally and running the entire suite. Live Firebase and real-browser audio/visual playtesting remain to be done after deployment.
