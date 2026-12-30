# Farkle — combined update: timeout, movable chat, alerts, spectators, host-skip catch-up and kick

Install this once over the previous **farkle-away-chat-update** (the last update confirmed installed). It includes all subsequent changes, including the earlier timeout/alerts ZIP, so do not install that separate ZIP first. It does not contain firebase-config.js or changes to your cleanup workflow or credential secrets.

## New features

- Normal online turns have a ten-second first-roll deadline, with a visible countdown during the last five seconds. The first successful roll action cancels the deadline; it never interrupts later rolls, saving or banking. Expiry marks an inactive player away and gives an unplayed regular turn credit. Later away turns retain the existing eight-second wait. Catch-up turns deferred before rolling preserve the original credit. All-away pauses prevent infinite credit. Offline practice is untimed.
- Chat opens automatically on entering an online room. Move it by dragging its header/grip with a mouse or touch, or tab to the header and use arrow keys (Shift = larger steps). Position is saved locally, clamped within the screen on resize, and does not affect other players. Chat can still close and reopen.
- Own-turn notification: a short original chime and a single smooth, contrasting colour pulse on the dice area. For near-gray colours, the pulse uses a clear contrast colour. Reduced-motion mode uses a temporary outline. Enable/disable either cue in Appearance > Turn alerts. Both are on by default and local to each player. Browser sound requires interaction (joining or creating a room normally provides it), and mute or autoplay settings can still prevent playback.
- **INSTANT FARKLE!** announces a failed first roll, including an opening steal roll. Later rolls, including hot dice rerolls, use the normal Farkle notice. Notices reveal after the dice animation; the extra delay before passing the turn remains.
- A warning above Roll / Save / Bank shows the exact unbanked points at risk plus a separate third-consecutive-Farkle penalty if it applies. This is informational, not a blocking prompt.
- New members can join a playing or finished room as spectators using the same join code/name. They can see all current rolls, scores, notices and room chat, and can send chat messages. They have no score, turn, catch-up credit, turn alert or gameplay controls in the current game. Existing participants reconnecting with the same Firebase identity resume their original player slot. At rematch/restart the lobby makes spectators eligible; after End game, the next Play again / Start game includes connected spectators. The host can kick a spectator, and banned or closed-room joins stay blocked. The existing limit of 12 room members total (players plus spectators) remains unchanged.
- Manual host **Skip current player** now earns one missed-turn credit, including if that regular turn was already partly played. Unbanked points from the skipped turn are still lost. The player remains active in normal play and gets the additional turn after their next regular turn; if already away, they can return normally. A host-skip of an already-earned catch-up turn keeps the same credit rather than generating another. During final turns, the host skip also marks the player away so they can explicitly return to take the saved turn before the final-round game ends. Instant-win mode and explicit host End game still end the match as before.

- Host **Kick** replaces Remove in player and spectator lists. A confirmation explains the action. Kicked participants disappear from the lobby and scoreboard; their score, missed-turn credits, recent turn history and last Farkle display are purged. If they were the current player the correct next seat takes over, and if a finished game's winner is kicked the result reflects the remaining scores. A previous bank belonging to a kicked player can no longer be inherited. Other players keep their points. The existing room-local ban is preserved so the same member cannot rejoin; the member record remains in Firebase for presence/ban handling and chat history is retained.

## Install later when ready

1. Open the existing repository's Codespace. Run `git status` and check for unrelated edits. If safely up to date (old ZIP files may be untracked), pull the latest main branch:

   ```bash
   git pull --rebase origin main
   ```

2. Upload the combined ZIP in the repository root, next to index.html, and unpack it:

   ```bash
   unzip -o farkle-combined-kick-update.zip
   ```

3. Open database.rules.json in Codespaces. The only rule change from the already installed away/chat update expands new own-member admission to playing and finished rooms, with existing bans and host-only state authority intact. The chat rules, cleanup account UID and all other Firebase rules remain unchanged. As of the confirmed setup, the cleanup UID is `ZNj907JIbrNnNnfzb3vAVMZppPw2`. If it changed after that, update all three occurrences before publishing.
4. In Firebase Console > Realtime Database > Rules, copy the **whole** new database.rules.json and click **Publish**. No authentication changes, API configuration changes or GitHub Actions secret changes are necessary.
5. In Codespaces, run:

   ```bash
   npm test
   git add app.js game.js multiplayer.js index.html style.css ui-helpers.js turn-sound.js database.rules.json tests/timeout.test.js tests/turn-alerts.test.js tests/spectator-skips.test.js tests/kick.test.js tests/game.test.js tests/multiplayer.test.js UPDATE-ALL-LATEST.md
   git commit -m "Add inactivity timeout, turn alerts, spectators and host skip catch-up and kick"
   git pull --rebase origin main
   git push origin main
   ```

   If a Git conflict appears, resolve it rather than force-pushing. Don't commit the ZIP.
6. Wait for GitHub Pages to redeploy. Everyone hard-refreshes (Ctrl+Shift+R or Cmd+Shift+R) and starts a fresh game. All clients should use the same version. A turn in progress before updating may not have a deadline until the next game action or turn.
7. Test a new late spectator in a separate browser profile: watch, send chat, verify no Roll/Bank controls or score, then have the host End game / Play again / Start game and confirm that connected member joins the next roster. Test host manual skip, timeout countdown, alert preferences, the risk warning, and kick a scoring player to verify their score and recent turns disappear. Run the existing cleanup workflow in dry_run mode if you want to verify that its authorization is still intact.

## Verification

84 automated tests pass, including original scoring, cleanup and multiplayer tests, previous away/chat tests, deadlines, chat position, cue and sound scheduling, Instant Farkle, risk warning, simulated spectator admission/chat/reconnection/rematch, host-skip credit, and kick score/history removal and turn progression. HTML IDs and JavaScript syntax checked. Only the member-join rule was altered. The local browser binary is unavailable, so live Firebase rule enforcement, visual rendering and sound playback still need verifying in your deployed game.

The host must remain connected for authoritative turn processing. Browser background-tab timer throttling or network latency may delay timeout beyond its nominal deadline. The room limit remains twelve members, including watchers; host can remove someone to free a slot.
