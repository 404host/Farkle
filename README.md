# Farkle — GitHub Pages multiplayer

An original, browser-based Farkle game for 2–12 friends. It uses a static HTML/CSS/JavaScript website plus Firebase Realtime Database and anonymous authentication. You do not need a web server, Node.js installation, npm install, paid Firebase plan or player accounts to deploy it.

## What's included

- Room codes (automatically generated or chosen by the creator), invite links and custom player names.
- Synchronized game state, scoreboards, turn actions, roll results and host permissions.
- Independent native colour selectors for background, dice and scoring highlight border; saved on each browser.
- Highlights for all dice that belong to a scoring subset; selected dice are raised and outlined. Invalid subsets cannot be saved or banked.
- Farkles, hot dice, rematches, reconnecting from the same browser and final rounds.
- Host-configurable winning target, first bank and every-bank minimums, triple-one value, final-round policy, cumulative scoring, building on a previous bank and individual pair values.
- Offline solo practice with the same game engine, without Firebase.
- No copied artwork, source code, branding or interface from other Farkle websites.

## Part A — Create a Firebase project (one time)

1. Visit https://console.firebase.google.com/ and sign in with a Google account.
2. Select **Create a project** (or **Add project**). Name it e.g. `Farkle Online`. Continue through setup. Google Analytics is optional and is not used by this game, so you can turn it off.
3. Keep the **Spark (no-cost)** plan. Do not enable billing for this small friends-only game unless you deliberately want to upgrade. Spark has limits; Firebase currently documents 100 simultaneous Realtime Database connections and 1 GB of storage / 10 GB of downloaded data per month. If limits are exceeded, service may be restricted rather than billed.
4. In the project's left navigation, open **Authentication** (sometimes under **Security** or **Build**). Click **Get started**, open the **Sign-in method** tab, choose **Anonymous**, enable it and **Save**.
   - This gives each browser a temporary Firebase identity behind the scenes. Players still just type a name and a code. Do not enable email/password sign-in: the game does not need it.
5. Open **Realtime Database** (sometimes under **Databases & Storage** or **Build**) and click **Create database**. Do not choose Cloud Firestore.
6. Choose a database region (a European region is a reasonable choice for a Europe-based group). Choose **Start in locked mode** and create the database.
7. In Realtime Database, select the **Rules** tab. Open the supplied `database.rules.json` in a text editor, copy its entire contents, replace the rules in the Firebase console, and click **Publish**. Do not use the test-mode rules or set read/write to true globally.
8. Return to the database **Data** tab and copy the database URL displayed at the top. It may look like:
   - `https://your-project-default-rtdb.europe-west1.firebasedatabase.app`
   - `https://your-project-default-rtdb.firebaseio.com`
   Use your exact URL (not these example values).

## Part B — Link the website to Firebase

1. Open Project Overview in Firebase. Select the web icon (`</>`) under the project name to register a **Web app** (or go to the gear icon > Project settings > General > Your apps > Add app > Web).
2. Enter a nickname, for example `Farkle Web`. Leave Firebase Hosting unchecked; GitHub Pages will host your site. Click **Register app**.
3. Firebase will show a code snippet containing a `firebaseConfig` object. Copy the values from that object. You can also find these later in Project settings > General > Your apps > SDK setup and configuration > Config.
4. Open `firebase-config.js` in your downloaded game folder. Replace the blank strings with your own configuration values. Keep the `export const firebaseConfig =` declaration. For example (PLACEHOLDERS ONLY — copy real values from your console):

```js
export const firebaseConfig = {
  apiKey: "YOUR_FIREBASE_WEB_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  databaseURL: "https://YOUR_ACTUAL_REALTIME_DATABASE_URL",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_STORAGE_BUCKET",
  messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
  appId: "YOUR_APP_ID"
};
```

If the Firebase web config does not include `databaseURL`, paste the URL you copied in Part A into that line manually. If it does include it, use the actual value. Keep the quotes, commas and braces as shown.

**Important:** this is the public client configuration provided for web apps; it is intended to be distributed with client-side code. Do not paste a service account JSON file, private key, Admin SDK secret, or Google password into the repository. Database rules and anonymous identity are required, not the secrecy of the client config.

Official Firebase guides:
- https://firebase.google.com/docs/web/setup
- https://firebase.google.com/docs/web/alt-setup
- https://firebase.google.com/docs/database/web/start
- https://firebase.google.com/docs/auth/web/anonymous-auth
- https://firebase.google.com/docs/database/security
- https://firebase.google.com/docs/database/usage/limits

## Part C — Publish via GitHub Pages

1. Sign in at https://github.com/ and create a new **public** repository, e.g. `farkle-online`. Public repositories support GitHub Pages on GitHub Free.
2. Extract the supplied ZIP. Open the extracted folder. Upload the **contents** of the folder to the repository root, not the ZIP file or an extra containing folder.
   - GitHub website: open the repository, select **Add file > Upload files**, drag in the extracted files, then commit the changes.
   - The important root-level files are `index.html`, `style.css`, `app.js`, `game.js`, `multiplayer.js`, `firebase-config.js`, `favicon.svg`, and `.nojekyll` (an empty file; it may be hidden in your file manager). Also upload README, database rules and tests if desired. If missing, create the empty `.nojekyll` file from GitHub's Add file option.
   - If you edit the config after uploading, open `firebase-config.js` in GitHub, click the pencil/edit icon, paste your actual config and commit it.
3. In the repository menu, select **Settings > Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**. Select branch **main** (or the branch you use), folder **/ (root)**, then **Save**.
5. Wait for the deployment. Open the published URL shown on the Pages settings screen. It is usually:
   `https://YOUR-GITHUB-USERNAME.github.io/farkle-online/`
6. In Firebase, open Authentication > Settings > Authorized domains. Add your actual Pages hostname, e.g. `YOUR-GITHUB-USERNAME.github.io`, if it is not already listed. Enter only the hostname, not `https://` or any repository path. Anonymous sign-in does not normally use an OAuth redirect; this is also a helpful check if you encounter an authorization error.
7. Open the published site in your browser and refresh once after any config change.

Official GitHub guide: https://docs.github.com/en/pages/quickstart

## Part D — Verify online play before inviting friends

Use two separate browser profiles/devices (for example one normal browser window and one private/incognito window). Two tabs in the same profile share the anonymous identity and will be regarded as the same player.

1. On the first device, enter a name and leave the room-code field blank. Click **Create a room**. You can alternatively choose your own code of 4–16 letters/numbers; a randomized 8-character code is recommended.
2. Copy the invite link or room code from the lobby. On the second device, open the URL, enter a different name, and click **Join room**.
3. Both should appear as connected. Only the host sees the House rules and Start game controls. Choose rules, including a target and pair values, then start.
4. Roll dice on the active player's screen. Confirm the same values appear on both screens. Choose highlighted dice; save and bank them when possible. Confirm score and turn synchronization.
5. Use **Appearance** on one device to change the three colours. Confirm the other device retains its own colours.
6. Refresh one device. Enter the same room code and click Join room; it should reconnect with the same anonymous browser identity and keep the game state.
7. If the host refreshes/disconnects, the game pauses until the same host browser reconnects. Confirm this works before using it for a long match.

In the lobby or match, the host can use Remove on another player (including disconnected members), skip the current player, restart, end the game or run a rematch. Rules are locked during a match. If a browser loses its anonymous identity (e.g. clearing site data or closing a private browsing session), it is treated as a different player. New identities can join only in the lobby.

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

## Local development and offline play

To test the app before the Firebase setup, publish it on GitHub Pages and click **Try offline practice**, or serve the files locally. Opening `index.html` directly by double-clicking may not work because browsers restrict JavaScript modules on file URLs.

Optional local preview (Python installed):

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000` and select **Try offline practice**. Run the server from the extracted game directory. Offline practice is solo, not AI. No Firebase credentials are required.

Optional developer tests (Node.js 20+):

```sh
npm test
```

The test suite has no dependencies. It covers the scoring table, all 55,986 ordered rolls of one through six dice, pair scoring, highlight validity, Farkles, hot dice, entry requirements, cumulative scoring, previous-bank building, end-game policies, ties, turn permissions, stale actions, removal, and a mocked multiplayer transport including deterministic transaction retries. Security rules receive a static structural check, not an emulator or live server check. The real Firebase connection and actual browser layout require the deployment smoke test in Part D.

## Troubleshooting

| Symptom | Check |
|---|---|
| Offline setup banner, online play not configured | `firebase-config.js` still has empty strings. Fill in the real config and commit. |
| Auth error / operation not allowed | In Firebase Authentication, enable the Anonymous sign-in method. Verify API key and project ID. |
| Permission denied | Publish the supplied rules in **Realtime Database > Rules**. Check the URL points to the same project. Never solve this by opening the database to everyone. |
| Database URL missing/invalid | Copy the actual database URL from Realtime Database > Data and paste it into `databaseURL`. Do not use the Console URL. |
| Site shows 404 | GitHub Pages is deploying the wrong branch/folder, or `index.html` is not at the root. |
| Same person appears on both devices | Test with separate browser profiles or different devices. Normal tabs share identity. |
| Create room says already taken | Clear the room code before Create or choose a new unique code. |
| Host offline / syncing | Reopen the host on the same device/profile and join the same code. Check connectivity and Firebase limits. |
| Capped free usage | Review the Firebase Usage dashboard and reduce traffic. Do not upgrade billing unless you intend to. |
| Changes not visible | Wait for Pages deploy to finish, then hard-refresh. Ensure all new source files were committed. |

## Privacy, security, and limitations

This is designed for trusted friends, not high-stakes or competitive gaming. The host browser validates game actions, uses cryptographically secure randomness and writes the shared state; other players submit requests to it. Host identity is enforced by database rules. The host could still modify browser code or state; no independent server verifies the host. There is no host migration. If the host disconnects, gameplay waits for the host to return in the same browser profile. Guests rejoin under the same stored identity. A known/guessed room code permits authenticated access to that room; random codes are recommended, but they are not private passwords. Room lists are not publicly readable. Avoid personal or sensitive information in names, codes and game data.

The database stores room codes, player display names, anonymous user IDs, presence, rules and game state. Rooms and anonymous accounts are not automatically deleted. For occasional cleanup, an owner can manually delete obsolete room records from the Firebase console (deleting a room ends that room for players). If you share the project widely, add stricter server-side room admission, cleanup, rate limits, and authoritative backend validation.

No ads, analytics, account registration form, paid purchases or music are included.

## File map

- `index.html`: webpage and dialogs
- `style.css`: responsive layout and dynamic colour styles
- `app.js`: browser interactions
- `game.js`: independent scoring/state reducer
- `multiplayer.js`: Firebase synchronization and local practice
- `firebase-config.js`: your public client configuration
- `database.rules.json`: Firebase rules to publish in the console
- `favicon.svg`: original game icon
- `.nojekyll`: plain static GitHub Pages deployment
- `tests/`, `package.json`: optional automated test suite
