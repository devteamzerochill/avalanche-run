# Avalanche Run FTUE Storybook

The eight prototype stories use an illustrated slope and mock scores, sign-in, and Shards. The three **Feature tours** stories open Missions, Shop, and Ranks in a local game build with an in-memory save. Reload a story to review its first opening again.

From this directory, run `npm install` once, then `npm run storybook`. Open [First launch](http://127.0.0.1:6016/?path=/story/avalanche-run--first-launch). Use the Storybook sidebar to open each part of the onboarding plan. The viewport menu can switch to a phone preview and rotate it.

- **Guided ride** supports buttons, pointer gestures on the slope, and keyboard input. Choose the input style in the Controls menu. Try a missed jump or a late release to see retry feedback.
- **Survive and score** steps through a near miss, a clean jump, a perfect grab, and a dash pad.
- **Daily Mountain and Ranks** switches between the two boards and previews the Daily best ghost.
- **Missions and Shop** previews a mission reward, a streak unlock, and equipping gear with mock balances.
- **How to Play** links back to the tutorials and practice.
- **Race tutorial** includes low balance, automatic start, a win, a wipeout, and a cancellation refund. Check-in starts an eight-second sample countdown.

Under **Version check**, open **Please update first** to try returning from the simulated store before or after installing the update. Open **Retry** to test a launch with no cached version check. In Storybook Controls, change **Result on retry** to try a restored connection, a continued outage, or an update requirement. A successful check opens the local game with a temporary save. Use the Storybook remount button to restart either flow.

`npm run build` creates a static Storybook in `storybook-static/`.
