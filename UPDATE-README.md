# Farkle gameplay, colours and automatic room cleanup update

This is an overlay for the existing Farkle GitHub Pages project. It includes the previous notices, dice animation and four-colour update as well.

## What's new

- Select and save scoring dice repeatedly in one roll, including separate combinations. You can also save across multiple rolls as before. After saving a subset you can select the remaining scoring dice, roll, or bank. The Roll button waits until your current selection is saved or deselected.
- A Farkle stays on the current player for the dice animation (760 ms) plus 1,000 ms. The host resolves the pending Farkle automatically. Each observing browser also preserves the full reveal time, even if snapshots arrive close together. This does not block the rest of the game longer than required.
- Host house rule: **Penalty after 3 consecutive Farkles**. Enter 0 to disable or a positive custom integer to deduct. It is counted separately for each player across their own turns. Banking resets the streak; the third Farkle deducts that amount and resets the streak. A host skip neither counts nor resets a streak. The score is allowed to be negative.
- Profile picture (initial avatar) colour selector. This is saved on the device and synchronized so other players see your avatar colour.
- Unified accent colour: logo, active-player highlight/border, potential-bank score, primary Bank button and other accent details. The accent is local per device, like other appearance colours, with automatic contrasting button/mark text.
- Room inactivity tracking with server timestamps and connection presence records.
- GitHub Actions cleanup that checks hourly for rooms with no connected players for at least 24 hours, conditionally deletes only unchanged expired rooms, and safely starts a 24-hour clock the first time a legacy empty room is observed.

## Part 1 — Install the update

Keep your existing repository and Firebase project. **Do not overwrite firebase-config.js.** The ZIP intentionally contains no Firebase configuration or credentials.

1. In GitHub Codespaces, sync the latest changes (run **git status**, then **git pull --rebase origin main** if your working tree is clean).
2. Upload this ZIP to your existing Codespace repository root, or extract it locally and upload its contents. If you upload the ZIP, run in the Codespace terminal:
   
   ```bash
   unzip -o farkle-gameplay-cleanup-update.zip
   ```

3. Make sure the files are at the same level as the existing index.html, not in an additional nested folder. The ZIP includes the hidden .github directory and the scripts directory. These must be kept for cleanup to function. It also includes updated automated tests.
4. Before pushing the game, go to Firebase Realtime Database > Rules. Replace the old rules with the new database.rules.json contents and click Publish. The placeholder cleanup UID temporarily disables automated cleanup, but the game, avatar colours, presence and new rules still work. You can complete Part 2 first to avoid publishing rules twice.
5. In Codespaces, save and commit only the update files (do not add the update ZIP itself):

   ```bash
   git add app.js game.js index.html style.css multiplayer.js database.rules.json scripts/ .github/ tests/ UPDATE-README.md
   git commit -m "Fix turn handling, add penalty and colours, automate room cleanup"
   git pull --rebase origin main
   git push origin main
   ```

   If Git reports a conflict, stop and resolve it rather than force-pushing.
6. Wait for GitHub Pages to redeploy. Hard-refresh all devices (Ctrl+Shift+R on Windows/Linux, Cmd+Shift+R on macOS) and start a fresh test room. A mix of old and new client versions can interfere with delayed Farkle resolution and inactivity tracking, so refresh everyone.

## Part 2 — Enable the unattended room cleanup (one-time setup)

The game itself tracks room inactivity. A scheduled job is needed for deleting an empty room while **no browsers are open**. The supplied GitHub Actions workflow runs hourly without a Firebase service account or a dedicated server. It uses a dedicated Firebase Authentication user whose UID is granted only the cleanup-specific permissions in the database rules. Keep your existing Anonymous sign-in enabled.

### A. Create a dedicated Firebase cleanup user

1. Open Firebase Console > your FARKLE project > **Authentication > Sign-in method**.
2. Enable **Email/Password** in addition to the already enabled Anonymous provider.
3. Go to **Authentication > Users**, choose **Add user**, and create a dedicated email/password application user just for the cleanup. Use a unique email address you control (an alias is fine) and a strong, unique password. This is NOT your Google sign-in or your Firebase administrator account. Do not reuse your personal password or share the new password in chat.
4. Copy the new user's **UID** (not the email or password).
5. In the repository's updated database.rules.json, replace every occurrence of REPLACE_WITH_CLEANUP_USER_UID with that exact UID (three occurrences). Save it.
6. In Firebase > Realtime Database > Rules, copy the **entire updated rules file**, replacing the previous rules, and click Publish. The exact UID is what authorizes the cleanup user; other anonymous/password users do not get global room listing or expiration deletion permissions. The cleaner can read rooms to verify inactivity, mark legacy rooms and delete eligible expired rooms, but cannot generally overwrite room data. Never make the database publicly writable.

The cleanup user is a Firebase application account with a restricted database role, not an IAM administrator or service account.

### B. Add GitHub Actions secrets

1. Open your Farkle repository in GitHub (not the Codespace).
2. Choose **Settings > Secrets and variables > Actions**.
3. Click **New repository secret** and add:

| Secret name | Value |
|---|---|
| FIREBASE_CLEANUP_EMAIL | Email address of the dedicated cleanup user |
| FIREBASE_CLEANUP_PASSWORD | The unique password you set for the cleanup user |

Only enter the password in Firebase's Add user dialog and the GitHub secret form. Never paste it into firebase-config.js, the repository source, commits, a chat message or a terminal command. You do not need a Firebase service account private key.

### C. Test the cleanup workflow

1. Finish Part 1 and push the revised rules and hidden .github/workflows/cleanup-rooms.yml to the repository's default branch (main).
2. Open the repository **Actions** tab and find **Cleanup inactive Farkle rooms**. Enable Actions/workflow if prompted.
3. Click **Run workflow**. Keep the **dry_run** input checked for the first run. It authenticates and checks the rooms without deleting or changing anything.
4. Open that run and read the step output. Counts report checked/eligible rooms; no room codes or secret values are printed.
5. Scheduled runs run hourly at minute 17, actively removing eligible rooms. A manual run with dry_run unchecked actually cleans eligible rooms. Do not run that if you only want a preview.

### Timing and limitations

- The previous version did not automatically delete rooms. A modern room starts its idle timer when the last player disconnects (server timestamp). Any reconnect resets the timer. Rooms that still have an active connection are protected, even if an old timestamp is present.
- The hourly check means typical deletion is around **24–25 hours after the last disconnect**, not at the exact 24-hour second. GitHub may delay scheduled runs, and public repositories can have scheduled workflows disabled after 60 days of no repository activity. You can re-enable the workflow or run it manually. No job means no automatic deletion.
- Old rooms without new activity data receive a safe new inactivity timer the first time cleanup observes them empty. This avoids prematurely deleting an old room. If an old room is observed occupied, its legacy timer is reset. Old clients need to refresh so new connection and disconnect timestamps work correctly.
- Cleanup uses both player presence records and an activity presence index. A conditional ETag deletion is refused by Firebase if a room changes between inspection and deletion. The database rules also reject premature cleanup.
- Deletion permanently removes the room, its game state, and associated player/score records. An expired code can be created again. The cleaner does not delete Firebase Authentication accounts, the Firebase project or your repository. The account itself still follows Firebase account rules.
- The GitHub workflow is intended for a small friends-only repository. Check GitHub plan quotas if using a private repository; check the Firebase free usage limits. No Firebase billing upgrade is needed for this approach.

Official guides:
- Firebase presence: https://firebase.google.com/docs/database/web/offline-capabilities
- Firebase Auth REST: https://firebase.google.com/docs/reference/rest/auth
- Firebase conditional requests: https://firebase.google.com/docs/reference/rest/database
- GitHub schedules: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule

## Test before your next game

1. Start a new room with two distinct browser profiles.
2. Roll and save a subset of scoring dice. Save another valid subset from the same roll without rerolling. Check turn score, the highlighted remaining dice, and then roll/bank as intended.
3. Confirm Farkle animation fully reveals the failed roll, the Farkle announcement appears, and the next player cannot roll until another second passes.
4. Set a small custom three-Farkle penalty and verify the scoreboard tracks each player's streak; a successful bank resets it.
5. Change avatar colour and verify the other browser sees the new colour. Change accent colour and verify only your browser's game colours change.
6. Close both players' tabs. After Firebase registers disconnection, the room's activity.lastSeen should contain a new server timestamp and both activity/connections and members' connections should be empty.
7. Run the GitHub workflow in dry-run mode. It must not delete recent rooms. Keep the scheduled workflow enabled.

31 automated tests passed, including original scoring/turn tests, repeated saving from the same roll, the delayed host resolution, penalty reset, simulated multi-client avatar and timer synchronization, cleanup timing, legacy room handling and conditional deletion with a simulated concurrent change. The Firebase rules have been checked structurally; the actual published Firebase rules, live browser appearance and scheduled workflow must still be verified in your project.
