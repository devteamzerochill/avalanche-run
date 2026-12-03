# Zero Chill sign-in in the apps

The phone apps sign players in with their Zero Chill account through zerochill.com in the phone's own browser, then the browser hands them back to the game (OAuth 2.1 Authorization Code + PKCE, public client, no secret). It is the same flow as Last Run Legends and Bramble Bay. Source: the backend team's handoff `game-sign-in-handoff-avalanche-bramble.md` (2026-12-02). The email and password form stays under the button (owner, 2026-12-03).

## Values (from the handoff)

| | |
|---|---|
| `client_id` | `2bc24b90-dad8-4222-8363-c4ba64b709e7` (`CONFIG.online.sso`) |
| `redirect_uri` | `avalancherun://auth/callback` (must match exactly; ask the Zero Chill team for any other link, such as a QA one) |
| Authorize | `https://llnwrhbftwtgkzpvsbwj.supabase.co/auth/v1/oauth/authorize` |
| Token | `https://llnwrhbftwtgkzpvsbwj.supabase.co/auth/v1/oauth/token` (form-encoded) |
| Scopes | `openid email profile offline_access`, PKCE `S256` |

## How it works (`src/systems/live.js`)

1. Account › **Sign in with Zero Chill** → `signInSso()` makes a `code_verifier`, its S256 `code_challenge` and a `state`, keeps the verifier and state in `localStorage` (the phone may close the game while the player is in the browser), and opens the authorize URL with `@capacitor/browser` (Chrome Custom Tab on Android, Safari view on iOS; never an embedded WebView, which Google sign-in refuses).
2. zerochill.com signs the player in (email/password, Google, Apple…) and asks first-time players to approve.
3. The phone opens `avalancherun://auth/callback?code=…&state=…`. `@capacitor/app` delivers it (`appUrlOpen`, or `getLaunchUrl` if the link started the game). The game closes the browser, rejects a different `state`, and exchanges the code for tokens.
4. The session is saved like an email sign-in, with `kind: 'oauth'`. It refreshes at the OAuth token endpoint with the `client_id`, always keeping the new refresh token (they rotate). Signing out only forgets the tokens on the phone: `/logout` would end the player's website session too.
5. Closing the browser without finishing settles quietly after a short wait (`cancelled`); **Deny** shows "Sign-in was cancelled on zerochill.com."

Native setup: the `avalancherun://auth/callback` intent filter on `MainActivity` (Android) and the `avalancherun` URL scheme in `Info.plist` (iOS; `SceneDelegate` already forwards links to Capacitor).

## The button wears zerochill.com's style

Like every Zero Chill game, the sign-in button follows the website, not the game (owner, 2026-12-03): the site's primary button (orange `#f06000`, near-black `#060403` text in Orbitron capitals, 6px corners, an orange glow) with the Zero Chill fox badge, kept slim (about 40px tall on a phone: a 30px badge, 5px padding). After any sign-in the game says "Welcome, [name]" with the player's zerochill.com display name, then username, then the start of their email (`playerName()`, from `profiles`). The files are in `assets/brand/` (the logo shrunk from zerochill.com's, and Orbitron under the SIL Open Font License, `Orbitron-OFL.txt`); the `@font-face` sits in `index.html` so its path works in every build.

## Verified

- 2026-12-03, BlueStacks Air (release-signed APK of `feature/zero-chill-sso`): signed out, Sign in with Zero Chill → zerochill.com in a Custom Tab → back in the game signed in. The backend shows the new session created through OAuth by Avalanche Run's client.

## Still to check

- iPhone (Safari view, Apple sign-in).
- Google sign-in, Deny, and a refresh after the hour-long token expires.
- Returning players already signed in on zerochill.com go straight back to the game. The website's app-link fix (handoff, section 7) is live: checked 2026-12-03 in zerochill.com's published code, whose approval page hands the app link to the browser directly instead of showing "Redirect blocked: unsafe protocol". Not yet tried on a phone as a returning player.
