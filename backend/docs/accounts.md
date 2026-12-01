# Cine-Nova accounts and saved collections

One Firebase account provides favorites, watchlists, recommendations, reviews, and ratings.
Users never need a TMDb account. The server's TMDb API key only retrieves catalog metadata
and related titles; it does not save every user's choices to the API owner's TMDb account.

## Setup and startup

1. Configure a TMDb application credential (`TMDB_READ_ACCESS_TOKEN` or `TMDB_API_KEY`) in `backend/.env`.
2. Configure Firebase Authentication and the web app settings described below.
3. Configure the Admin SDK using `backend/serviceAccountKey.json` or Application Default Credentials.
4. Create the `(default)` Cloud Firestore database in the same Firebase project, using Standard edition and production rules. Ensure the Cloud Firestore API is enabled.
5. Apply `firestore.rules` and the review indexes in `firestore.indexes.json`. Library queries use automatic single-field indexes and require no additional composite indexes.
6. Run `npm start` from `backend`, then open `http://localhost:5001/app/`.

Keep server credentials out of frontend files and Git. The API checks Firebase ID tokens
before every private read or write. Direct browser Firestore access remains denied.
`TMDB_SESSION_ENCRYPTION_KEY` and `TMDB_AUTH_REDIRECT_URL` are no longer used.

## Google and phone registration

The sign-in dialog offers Google, phone, and email/password. First-time Google or
phone verification creates a Firebase user; subsequent verification signs that
user in. Phone sign-in opens a dedicated page so reCAPTCHA challenges remain
accessible outside the modal dialog.

1. Register a Web app in the Firebase project used by the Admin SDK. Set
   `FIREBASE_WEB_API_KEY`, `FIREBASE_PROJECT_ID`, and `FIREBASE_APP_ID` in
   `backend/.env`. `FIREBASE_AUTH_DOMAIN` defaults to `<project-id>.firebaseapp.com`.
2. Enable **Email/Password** and **Google** under Firebase Authentication providers.
   Set Google's support email. Add the development hostname to Authorized domains
   for Google sign-in, and the deployed hostname when using a hosted app.
3. Enable **Phone** and configure the SMS region policy for supported destinations.
   Real verification SMS requires the pay-as-you-go **Blaze** plan and is subject
   to provider pricing and quotas. This implementation does not enable billing,
   change cloud settings, or send test SMS automatically.
4. Serve the app from an authorized hosted domain for real phone authentication.
   Firebase's phone-auth documentation excludes `localhost` as a hosted domain
   for phone auth. Do not assume the local Google popup setup enables SMS login.
5. For development, configure Firebase fictional phone numbers and fixed test
   codes under the Phone provider. Follow the official testing/domain requirements;
   this app never disables reCAPTCHA or accepts hard-coded codes. Automated tests
   replace the SDK and API in isolation and send no SMS.
6. Restart the backend and refresh after changing its Web configuration.

Official references: [Google](https://firebase.google.com/docs/auth/web/google-signin),
[phone authentication and test numbers](https://firebase.google.com/docs/auth/web/phone-auth),
[SMS limits](https://firebase.google.com/docs/auth/limits), and
[Firebase CDN modules](https://firebase.google.com/docs/web/alt-setup).

Phone numbers must include the country code (for example, `+82 10 1234 5678`). The
user agrees to receive a verification SMS and to Google's phone-number handling
before requesting a code. reCAPTCHA protects the request. The app accepts a
six-digit code, supports correcting invalid codes, changing numbers, and resending
after a 60-second UI cooldown. Firebase enforces actual abuse and sending limits.
Leaving the page clears the pending confirmation and reCAPTCHA. An abandoned
verification cannot install a session after navigation. No code or pending
confirmation is stored in browser storage or sent to the Cine-Nova API.

`GET /api/auth/config` exposes only public Firebase Web configuration. Admin
credentials and TMDb secrets stay on the server. The frontend lazily loads the
pinned Firebase 13.4.0 Auth SDK with in-memory persistence. It sends the resulting
Firebase ID token to `/api/auth/me` for server verification before saving the
application's tab-scoped session; the SDK session is then cleared. The verified
profile includes `phoneNumber` for phone accounts, which need not have an email.
Refresh, protected APIs, and sign-out use the same session logic for all methods.

The app does not manually merge accounts by email or phone number. Missing
configuration, failed reCAPTCHA, invalid or expired codes, and SMS quotas produce
clear errors. Existing Firebase providers/accounts are not deleted by this UI
change; provider settings can be managed in the Firebase console.

## Cine-Nova authentication endpoints

| Method | Path | Request | Behavior |
| --- | --- | --- | --- |
| GET | `/api/auth/config` | None | Public Firebase web configuration for social sign-in; HTTP 503 if missing |
| POST | `/api/auth/signup` | `{ "email": "...", "password": "..." }` | Create a member and return tokens; HTTP 201 |
| POST | `/api/auth/login` | Same fields as signup | Sign in and return tokens |
| POST | `/api/auth/refresh` | `{ "refreshToken": "..." }` | Refresh the ID token |
| GET | `/api/auth/me` | Bearer authentication | Return uid, email, phoneNumber, displayName, and emailVerified |
| POST | `/api/auth/logout` | Bearer authentication | Revoke Firebase refresh tokens on **all devices** |

Signup passwords must contain at least eight characters. Any stronger password
policy configured in the Firebase project also applies. Passwords are forwarded
to Firebase and are not stored in Firestore, caches, or logs.

Signup/login response:

```json
{
  "uid": "firebase-user-id",
  "email": "user@example.com",
  "idToken": "FIREBASE_ID_TOKEN",
  "refreshToken": "FIREBASE_REFRESH_TOKEN",
  "expiresIn": 3600
}
```

Refresh responses contain the same token fields but omit `email`. Clients must
also replace their stored refresh token with the returned `refreshToken`.
Protected endpoints require `Authorization: Bearer <idToken>`. The Firebase Admin
SDK checks the signature, expiration, and revocation status; the server does not
use a uid supplied in the request body. Clients must clear their tokens after
logout. Saved collections remain in Firestore after sign-out.

Signup, login, and refresh share a limit of 30 attempts per IP per 15 minutes.
Exceeding the limit returns 429 with `Retry-After`. This limit is per server process;
use shared gateway limits when deploying multiple instances. Express retains its
default `trust proxy` setting. Configure the trusted proxy range explicitly when
deploying behind a proxy.

## Saved collection API

Every endpoint requires `Authorization: Bearer <Firebase ID token>` and returns
`Cache-Control: no-store`. The server obtains ownership only from the verified token.
Caller-supplied `uid`, `userId`, `account_id`, and `session_id` are rejected.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/account` | Signed-in Cine-Nova identity |
| POST | `/api/account/favorite` | Add or remove a movie/TV favorite |
| POST | `/api/account/watchlist` | Add or remove a movie/TV watchlist item |
| GET | `/api/account/favorite/movies` | Member's favorite movies |
| GET | `/api/account/favorite/tv` | Member's favorite TV shows |
| GET | `/api/account/watchlist/movies` | Member's movie watchlist |
| GET | `/api/account/watchlist/tv` | Member's TV watchlist |
| GET | `/api/account/recommendations` | Movie and TV recommendations from this member's saved lists |

Example bodies:

```json
{ "media_type": "movie", "media_id": 550, "favorite": true, "language": "en-US" }
```

```json
{ "media_type": "tv", "media_id": 1399, "watchlist": false }
```

Flags must be JSON booleans. Adding validates the title using the server's TMDb key,
then saves a small catalog snapshot in Firestore. Optional `language` selects the
snapshot language; it defaults to `en-US`. Repeated additions update the snapshot
without duplicating the entry or changing its original creation order. Removal
is idempotent and does not depend on TMDb availability.

Lists accept `page` (1–500), `sort_by` (`created_at.desc` or `created_at.asc`), and
`language` for client compatibility. List results use the saved snapshot language;
changing the browse language does not rewrite saved entries. Each API page contains
up to 20 items with `page`, `total_pages`, `total_results`, and `results`.
The web app groups pages to show 20, 40, or 60 items.

Favorites and watchlists are separate; removing a favorite never removes a watchlist
entry. Movie and TV IDs are also separate. Saved lists persist across sign-outs and
server restarts because Firestore, rather than browser memory, owns the records.

See [catalog.md](catalog.md) for recommendation limits and [schema.md](schema.md)
for storage paths. Reviews and ratings remain available through the native review API.

## Removed TMDb connection flow

The web app and `/api/account` no longer expose TMDb authorization, session linking,
TMDb-owned ratings, or TMDb custom lists. The standalone TMDb client still includes
its low-level Account API methods, but the Cine-Nova server does not call them for
member collections. Existing remote TMDb lists and old `tmdbAccountConnections`
documents are untouched; they are not automatically imported into local libraries.

## Troubleshooting

- `LIBRARY_NOT_CONFIGURED`: create the default Firestore database and enable its API. Firebase Authentication does not create this database.
- `LIBRARY_ACCESS_DENIED`: check the Admin SDK service account's Firestore IAM permissions.
- `LIBRARY_UNAVAILABLE`: retry after the database connection recovers.
- HTTP 401: sign in to Cine-Nova again.

No error is treated as a successful save. Tests use isolated storage and catalog doubles;
real persistence requires a configured Firestore database.
