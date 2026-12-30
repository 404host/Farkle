# Farkle — temporary away, catch-up turns, room chat, score animation fix

This ZIP is an overlay for the previous Farkle gameplay and cleanup update. It does not contain firebase-config.js, GitHub workflow files, cleanup scripts, passwords or other credentials. Your Firebase Web configuration, existing cleanup workflow and GitHub Actions secrets stay as they are.

## What's new

- In an online game, each player can choose **Temporary away** under their own name. When their turn begins (or they mark themselves away during a turn), an eight-second countdown starts. The host resolves the skip. No other player's turn is affected just by marking yourself away.
- A completely unplayed normal turn is saved as one missed-turn credit. The scoreboard shows the count to everyone. Away players can choose **Take lost turns (N)**, or **I'm back** if no turn was missed. On the next normal turn, a returning player gets their regular turn followed by their queued extra turns, consecutively. Banking or Farkling completes one extra turn; the normal scoring and entry rules apply. A makeup turn skipped before any roll keeps its existing credit rather than generating a new one.
- If someone goes away after rolling, they do not earn another shot at a roll they have already seen. When the countdown expires, already saved points are banked if they meet the room's minimum, otherwise the started turn ends without banking. Unselected dice never score automatically. Temporary-away skips do not count as Farkles.
- If everyone goes away, the game pauses without generating endless missed turns. If the end rule is finish round or all final turns, the game waits for outstanding earned turns after the normal final turns. The instant-win option is unchanged. The host can still end the match manually. Away status and credits reset on rematch.
- During a Farkle roll animation, both the visible Turn points and Potential bank retain the previous earned score. The loss is revealed when the dice animation completes. The previous extra one-second delay before advancing remains.
- **Chat** is available in the online room header. Open and close the chat panel, send plain-text messages of up to 500 characters, view sender names and message times, and see an unread count when closed. The chat is independent of the turn, can be used while away, and keeps an unsent draft when dice or the scoreboard update. The latest 100 messages are displayed; the connected host prunes older ones from Firebase. Chat remains with the room until cleanup, and is shared with the room participants, not an encrypted private messenger. Don't use it for sensitive work information.
- As in the original game, the host must remain connected for turn processing and automated skips. Browser background-tab timer throttling, a slow connection or a disconnected host can delay the countdown beyond eight seconds. Everyone should hard-refresh to get the same game version.

## Install

1. Open the existing repository's Codespace. Run `git status`. If there are unrelated uncommitted changes, review them first. If clean apart from old ZIP files, run `git pull --rebase origin main`.
2. Upload the new ZIP to the repository root beside index.html and run:

   ```bash
   unzip -o farkle-away-chat-update.zip
   ```

3. Open database.rules.json. This version includes chat permissions and keeps the cleanup UID previously confirmed for this project: `ZNj907JIbrNnNnfzb3vAVMZppPw2`. If that account has changed again, replace all three occurrences with its new UID before publishing.
4. In Firebase Console, go to Realtime Database > Rules. Copy the entire updated database.rules.json file into Rules and click Publish. The existing room, host, presence and cleanup permissions are otherwise unchanged. The new chat rules allow authenticated, non-banned room members to create messages under their own UID, and the host to remove old messages. The existing authentication and GitHub Actions secrets do not need to be recreated.
5. In Codespaces, run:

   ```bash
   npm test
   git add app.js game.js multiplayer.js index.html style.css database.rules.json tests/away.test.js tests/multiplayer.test.js UPDATE-AWAY-CHAT.md
   git commit -m "Add temporary away, catch-up turns, room chat and score reveal fix"
   git pull --rebase origin main
   git push origin main
   ```

   If a Git conflict appears, stop and resolve instead of force-pushing. Don't commit the ZIP.
6. Wait for GitHub Pages to redeploy. Everyone hard-refreshes (Ctrl+Shift+R or Cmd+Shift+R). Start a new room for testing.

## Test in two browsers

- Have player B mark themselves away while player A plays. On B's turn, watch the countdown reach zero and confirm it is A's turn again. Repeat twice, return as B and verify two credits are shown. On B's next turn, B plays the normal turn plus two more.
- Return before countdown zero and verify no missed turn is added. Test all players away and then return one.
- Save 100+ points, roll a Farkle, and check that the visible score stays until the animation finishes and the next turn waits another second.
- Open Chat in two browsers. Send and receive messages while the other player is rolling and while away. Verify text is not interpreted as HTML. Close Chat and verify the unread count; reopen to clear it.
- Run the existing GitHub Actions cleanup workflow with dry_run checked to confirm the permissions still work.

## Verification

47 automated tests pass, including the previous scoring/cleanup tests and new tests for away timing, catch-up credit accounting, final-round rules, concurrent status changes, Farkle score reveal, simulated multiplayer timer transitions, chat synchronization, history trimming, and structural Firebase rule constraints. The updated HTML IDs and JavaScript syntax were validated. The local browser smoke test could not launch because the Chromium binary was unavailable; live Firebase rules and browser behavior need checking in your deployed game.
