# Farkle — Chrome sound recovery, temporary kicks, and short codes

This incremental update is intended for the previously installed farkle-leaderboard-update.zip release.

## Changes

- The chime uses a running Web Audio context first, with a preloaded WAV fallback. Playback/resume waits have time limits. Failed attempts are retried up to three times while the same turn is unstarted. Focus or a real interaction can recover a blocked cue. Successful cues are not repeated on ordinary room updates.
- The chime is clearer and louder while retaining the same two-tone sound. Appearance > Turn alerts includes an audible Test sound button. Background alerts follow the authoritative turn rather than local animation timers. Away players are silent; pending alerts are canceled once a player starts rolling or is no longer eligible. Chrome can still freeze a tab or block/mute audio.
- Kick now enforces a ten-second cooldown for that room and anonymous browser identity. Expiry alone does not bring the player back. They must join the room explicitly. Old banked points, current-match history and saved-turn credits are not restored. Active-match re-entry is as a spectator; the player may use Join game. Legacy permanent kick records may be rejoined immediately after installing this patch.
- Room codes can contain 2–16 letters/numbers; automatically generated codes are still eight characters. The cleanup script recognizes two- and three-character room codes too. Short codes are easier to guess.
- Firebase rules enforce the re-entry timestamp and allow the shorter codes. The cleanup account UID, authentication, client config, cleanup schedule and secrets are unchanged.

## Install

1. Open the existing Farkle GitHub Codespace. Check git status and resolve unrelated changes first. Run:

   ```bash
   git pull --rebase origin main
   ```

2. Upload the ZIP into the repository root, next to index.html. Extract and test:

   ```bash
   unzip -o farkle-chrome-sound-room-update.zip
   npm test
   ```

   Expected: 116 tests pass, zero failures.

3. **Required: publish updated Firebase Realtime Database rules.** In Codespaces, open database.rules.json and copy the entire file. In Firebase Console, open this project's Realtime Database > Rules, replace the existing rules, and click Publish. The included rules preserve the confirmed cleanup account UID. If you have changed that UID after the previous setup, preserve your current UID before publishing. Do not edit Firebase authentication, firebase-config.js or GitHub Actions secrets.

4. Commit only the changed files, not the ZIP:

   ```bash
   git add app.js game.js multiplayer.js index.html ui-helpers.js turn-sound.js turn-chime.wav database.rules.json scripts/cleanup-rooms.mjs tests/game.test.js tests/kick.test.js tests/multiplayer.test.js tests/turn-alerts.test.js tests/cleanup.test.js UPDATE-CHROME-SOUND-AND-ROOMS.md
   git commit -m "Fix Chrome turn audio and allow temporary kicks and short rooms"
   git push origin main
   ```

   If the remote advanced, pull with git pull --rebase origin main and resolve any conflicts before pushing again.

5. Wait for GitHub Pages to redeploy. Everyone, including the host, should hard-refresh.

## Playtest

- Go to Appearance > Turn alerts > Test sound. Confirm the chime is audible. If not, check Chrome's site sound permissions and the device output/mute settings.
- Let a turn start while Chrome has focus and while another tab or application has focus. Confirm a single chime. Mark Temporary away and verify there is no automatic turn sound.
- Chrome Settings > Performance > Always keep these sites active: if sleeping tabs are a problem, add 404host.github.io. This improves the likelihood of timely alerts when tabbed out; it cannot overcome every browser/OS restriction.
- Kick a player. Verify they are removed, an immediate attempt to join is rejected, and an attempt after ten seconds succeeds. In an active match they return as a spectator without previous points or missed-turn credits. Check they can chat and opt into the game.
- Create a fresh room named AB (or another available two-character code) and join from a second browser profile. Confirm the host can start the match. Verify longer codes still work.
- The cleanup test now covers short codes. The existing 24-hour vacancy policy is unchanged.

## Verification

116 automated tests pass, including simulated sound recovery, failed/stalled promises, away cancellation, rejoin cooldown, host-authorized return, validation guards, short codes, cleanup and all previous Farkle features. The archive is tested over the prior release. Live Chrome audio and real Firebase rules behavior still need to be tested after publishing.
