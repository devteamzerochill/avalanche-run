# Per-game interstitial settings for website admin

Register these four entries for `avalanche-run` in the shared remote-config service. They can be reused by other games under their own game IDs. The website admin is the first editing surface. Use the existing Add key and Edit actions from the remote-config handoff.

| Key | Type | Avalanche Run initial value | Rule |
| --- | --- | --- | --- |
| `ads.interstitial.enabled` | boolean | `true` | Set to false to stop showing interstitials. |
| `ads.interstitial.every_runs` | integer | `3` | At least 1. Count completed solo runs since the last full-screen ad. |
| `ads.interstitial.min_gap_seconds` | integer | `120` | At least 0. Minimum seconds since the last full-screen ad closed. |
| `ads.interstitial.free_runs_per_day` | integer | `2` | At least 0. Protect this many completed solo runs each UTC day. |

## Admin writes

Use the website’s authenticated admin role. Validate the types and bounds above on writes, including edits. Store JSON booleans and integers. Each (game ID, key) has one value.

To create the switch, send `POST /api/v1/admin/games/avalanche-run/config` with:

```json
{"key":"ads.interstitial.enabled","type":"boolean","value":true}
```

To turn off interstitials, send `PUT /api/v1/admin/games/avalanche-run/config/ads.interstitial.enabled` with:

```json
{"type":"boolean","value":false}
```

Seed all four entries before pointing an app build at the service. To change several values during rollout, turn the switch off first and turn it on after saving the pacing values.

## Game reads and acceptance

The phone client reads each key using the public game-ID/key endpoint. For example, `GET /api/v1/games/avalanche-run/config/ads.interstitial.every_runs` returns:

```json
{"game_id":"avalanche-run","key":"ads.interstitial.every_runs","type":"integer","value":3}
```

- A foreground app refreshes about once a minute and again on return to the foreground. Edits affect the next eligible ad after refresh. An ad already on screen can finish.
- All three pacing rules must pass. Free daily runs also count toward the run interval. With initial values, a fresh install can first show an interstitial after solo run 3. A rewarded video or interstitial that was actually shown restarts the interval and gap. A no-fill does neither.
- Test with the switch off, after midnight UTC, and after a rewarded video. Practice, races and rematches do not count. Remove Ads and pending ownership checks continue to suppress interstitials. Banner and rewarded formats keep their own eligibility rules.
- With a configured service, an incomplete, invalid, failed or expired policy suppresses interstitials. Players still get their results. Before API rollout, Avalanche Run uses the bundled pacing values.

To connect staging, set `CONFIG.remoteConfig.baseUrl` in `src/config.js` to the website team's absolute HTTPS API base ending in `/api/v1` and allow reads from the mobile app origins.

## Staging cutover for launch and ads

The website team supplies the HTTPS API base ending in `/api/v1`, the verified numeric iOS App Store listing ID, and the eight seeded keys: the four ad settings above plus `android.min_build`, `android.update_url`, `ios.min_build`, and `ios.update_url`. The two minimums are positive JSON integers and the URLs are strings. Use the installed native build number when choosing the initial minimum.

Run the read-only probe from the game repository:

```sh
node tools/check-remote-config.mjs "$STAGING_API_BASE" "$IOS_APP_STORE_ID"
```

It reads and validates both platforms’ values, checks both store destinations, and checks CORS for the mobile origins. For a staging app build, set `CONFIG.remoteConfig.baseUrl` to that API base and `iosStoreId` to the listing ID as a string. Rebuild and sync the mobile app. Browser playtests can still use the mock links.

On a staging device, check a supported build, an outdated build, return from the store, and Retry after lowering the minimum. With no recent minimum, an outage blocks play. A validated minimum can cover a transient outage for 15 minutes. A missing or invalid minimum invalidates the cached copy. For ads, turn the staging switch off, resume the app and verify that interstitials stop. Restore the intended staging values after the playtest.
