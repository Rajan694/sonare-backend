# Sonare Backend Test Plan & Traceability Matrix

This document maps all backend test IDs to their specifications, assertions, and target endpoints/modules.

---

## 1. Authentication & Session Management

| Test ID             | Method / Scope               | Description & Assertions                                                                                                  |
| :------------------ | :--------------------------- | :------------------------------------------------------------------------------------------------------------------------ |
| `BE-AUTH-001`       | `POST /api/v1/auth/register` | Registers new user; returns 201 with accessToken, refreshToken, and user object.                                          |
| `BE-AUTH-002`       | `POST /api/v1/auth/register` | Rejects registration with missing email (400 BAD_REQUEST).                                                                |
| `BE-AUTH-003`       | `POST /api/v1/auth/register` | Rejects registration with missing password (400 BAD_REQUEST).                                                             |
| `BE-AUTH-004`       | `POST /api/v1/auth/register` | Rejects registration with missing displayName (400 BAD_REQUEST).                                                          |
| `BE-AUTH-005`       | `POST /api/v1/auth/register` | Rejects duplicate email registration with 409 EMAIL_TAKEN.                                                                |
| `BE-AUTH-006`       | `POST /api/v1/auth/login`    | Validates credentials; returns 200 with tokens and user profile.                                                          |
| `BE-AUTH-007`       | `POST /api/v1/auth/login`    | Rejects non-existent email with 401 INVALID_CREDENTIALS.                                                                  |
| `BE-AUTH-008`       | `POST /api/v1/auth/login`    | Rejects invalid password with 401 INVALID_CREDENTIALS.                                                                    |
| `BE-AUTH-009`       | `POST /api/v1/auth/login`    | Rejects login missing email with 400 BAD_REQUEST.                                                                         |
| `BE-AUTH-010`       | `POST /api/v1/auth/login`    | Rejects login missing password with 400 BAD_REQUEST.                                                                      |
| `BE-AUTH-011`       | `POST /api/v1/auth/refresh`  | Rotates refreshToken, issues new accessToken, deletes the spent row.                                                      |
| `BE-AUTH-012`       | `POST /api/v1/auth/refresh`  | Rejects refresh request missing refreshToken with 400 BAD_REQUEST.                                                        |
| `BE-AUTH-013`       | `POST /api/v1/auth/refresh`  | Rejects invalid or expired refresh token with 401 UNAUTHORIZED.                                                           |
| `BE-AUTH-014`       | `POST /api/v1/auth/refresh`  | Rejects refresh attempt for deleted user with 401 UNAUTHORIZED.                                                           |
| `BE-AUTH-015`       | `POST /api/v1/auth/logout`   | Deletes the refresh token row and returns ok: true.                                                                       |
| `BE-AUTH-016`       | `POST /api/v1/auth/logout`   | Gracefully handles empty logout request without error.                                                                    |
| `BE-AUTH-017`       | `requireAuth` middleware     | Rejects requests with missing Authorization header (401 UNAUTHORIZED).                                                    |
| `BE-AUTH-018`       | `requireAuth` middleware     | Rejects requests with non-Bearer Authorization scheme (401 UNAUTHORIZED).                                                 |
| `BE-AUTH-019`       | `requireAuth` middleware     | Rejects requests with invalid JWT structure or signature (401 UNAUTHORIZED).                                              |
| `BE-AUTH-021`       | `generateRefreshToken`       | Generates cryptographically strong random hex refresh token string.                                                       |
| `BE-AUTH-022`       | `POST /api/v1/auth/register` | Register with language 'hi' stores it in user_settings row.                                                               |
| `BE-AUTH-023`       | `POST /api/v1/auth/register` | Register with unsupported language code returns 400 BAD_REQUEST.                                                          |
| `BE-AUTH-024`       | `POST /api/v1/auth/register` | Register without language leaves user_settings language as null.                                                          |
| `BE-AUTH-025`       | `POST /api/v1/auth/register` | A short password and a bad email get codes of their own (PASSWORD_TOO_SHORT, INVALID_EMAIL) and keep the English message. |
| `BE-AUTH-EXTRA-001` | `POST /api/v1/auth/login`    | Handles corrupted password hash in DB gracefully with 401 UNAUTHORIZED.                                                   |
| `BE-AUTH-EXTRA-002` | `requireAuth` middleware     | Rejects expired access token with 401 UNAUTHORIZED.                                                                       |
| `BE-AUTH-EXTRA-003` | `requireAuth` middleware     | Rejects token signed with unrecognized secret with 401 UNAUTHORIZED.                                                      |
| `BE-AUTH-BR-001`    | `POST /api/v1/auth/refresh`  | Verifies user lookup failure path during refresh rotation.                                                                |
| `BE-AUTH-SEC-001`   | `POST /api/v1/auth/register` | Stored refresh token is the sha256 of the one returned to the client.                                                     |
| `BE-AUTH-SEC-002`   | `POST /api/v1/auth/login`    | Sixth wrong password for the same email in 15 minutes gives 429 with Retry-After (also as error.retryAfter).              |
| `BE-AUTH-SEC-003`   | `POST /api/v1/auth/login`    | A successful login resets the failed-attempt counter.                                                                     |
| `BE-AUTH-SEC-004`   | `requireAuth` middleware     | A known user is served from the 60 s id cache until forgotten.                                                            |
| `BE-AUTH-SEC-005`   | `requireAuth` middleware     | forgetAuthUser makes a deleted user's next request fail with 401.                                                         |
| `BE-AUTH-SEC-006`   | `POST /api/v1/auth/refresh`  | A refresh token older than 90 days is refused with 401.                                                                   |
| `BE-AUTH-SEC-007`   | `POST /api/v1/auth/refresh`  | Rotation deletes the spent row and leaves exactly one per session.                                                        |
| `BE-AUTH-SEC-008`   | refresh-token cleanup        | Removes revoked and 90-day-old rows, keeps live ones.                                                                     |
| `BE-SEC-001`        | CORS                         | Allows `http://localhost:<port>` origins outside production.                                                              |
| `BE-SEC-002`        | CORS                         | `http://localhost.evil.com` gets no CORS header and no 500.                                                               |
| `BE-SEC-003`        | CORS                         | Requests without an Origin header (mobile, curl) work.                                                                    |
| `BE-SEC-004`        | helmet                       | Security headers are set; cross-origin resource policy stays open for media.                                              |
| `BE-SEC-005`        | error handler                | Unexpected errors return a generic 500 message, never the internal one.                                                   |
| `BE-SEC-006`        | error handler                | A malformed JSON body gets 400 BAD_REQUEST.                                                                               |
| `BE-SEC-007`        | `GET /api/v1/healthz`        | Answers within 4 s with `piped: down` when Piped hangs.                                                                   |
| `BE-SEC-008`        | `GET /api/v1/healthz`        | Answers within 4 s when the TCP connect to Piped never completes.                                                         |

### Email verification & password reset

| Test ID        | Method / Scope                          | Description & Assertions                                                                                    |
| :------------- | :-------------------------------------- | :---------------------------------------------------------------------------------------------------------- |
| `BE-EMAIL-001` | `POST /api/v1/auth/register`            | Sends a verify link; lowercases the email; DB stores only the sha256 of the token.                          |
| `BE-EMAIL-002` | `POST /api/v1/auth/register`            | Still returns 201 when the email cannot be sent.                                                            |
| `BE-EMAIL-003` | `POST /api/v1/auth/verify-email`        | Marks the account verified (seen in /me and login); the link works once.                                    |
| `BE-EMAIL-004` | `POST /api/v1/auth/verify-email`        | Expired or unknown token gives 400 INVALID_TOKEN.                                                           |
| `BE-EMAIL-005` | `POST /api/v1/auth/resend-verification` | New link replaces the old one; 4th request in an hour gives 429.                                            |
| `BE-EMAIL-006` | `POST /api/v1/auth/resend-verification` | Verified account gets alreadyVerified and no email.                                                         |
| `BE-EMAIL-007` | `POST /api/v1/auth/forgot-password`     | Unknown email still answers ok and sends nothing.                                                           |
| `BE-EMAIL-008` | `POST /api/v1/auth/reset-password`      | New password works, old fails, refresh tokens deleted, email verified, token single-use.                    |
| `BE-EMAIL-009` | `POST /api/v1/auth/reset-password`      | Invalid token changes neither the password nor the sessions.                                                |
| `BE-EMAIL-010` | register / reset-password               | Passwords under 8 characters give 400.                                                                      |
| `BE-EMAIL-011` | `POST /api/v1/auth/forgot-password`     | 4th request for one email in an hour gives 429.                                                             |
| `BE-EMAIL-012` | `POST /api/v1/auth/login`               | Finds accounts stored with mixed-case emails.                                                               |
| `BE-EMAIL-013` | `POST /api/v1/auth/login`               | Signing in to an unverified account sends a fresh verify link.                                              |
| `BE-EMAIL-014` | `POST /api/v1/auth/login`               | Signing in to a verified account sends nothing.                                                             |
| `BE-EMAIL-015` | `POST /api/v1/auth/login`               | Sign-in links share Resend's 3-an-hour limit; a mail failure never blocks the sign-in.                      |
| `BE-EMAIL-016` | `POST /api/v1/auth/resend-verification` | Says when the mail didn't go out (502 MAIL_FAILED / 503 MAIL_UNAVAILABLE) instead of ok.                    |
| `BE-EMAIL-017` | `POST /api/v1/auth/forgot-password`     | A server that can't send mail answers 503 MAIL_UNAVAILABLE for any address.                                 |
| `BE-EMAIL-018` | `POST /api/v1/auth/forgot-password`     | A failed reset mail still answers ok, so accounts cannot be probed.                                         |
| `BE-EMAIL-019` | `POST /api/v1/auth/verify-email-code`   | The emailed code verifies the signed-in account once; "123 456" is accepted.                                |
| `BE-EMAIL-020` | `POST /api/v1/auth/verify-email-code`   | A wrong code gives 400 INVALID_CODE; after 5 wrong tries the code stops working.                            |
| `BE-EMAIL-021` | `POST /api/v1/auth/verify-email-code`   | Codes expire, a new email replaces the code, and a code only works for its account.                         |
| `BE-EMAIL-022` | `POST /api/v1/auth/verify-email-code`   | Needs a signed-in account (401) and six digits (400 CODE_FORMAT).                                           |
| `BE-EMAIL-023` | `POST /api/v1/auth/verify-reset-code`   | The emailed reset code buys a reset token; reset-password then sets the new password; codes are single-use. |
| `BE-EMAIL-024` | `POST /api/v1/auth/verify-reset-code`   | Wrong codes are refused, five end the code, unknown addresses and email-verify codes don't work.            |
| `BE-EMAIL-025` | `POST /api/v1/auth/change-password`     | Needs the current password; other devices are signed out, this one gets a fresh session.                    |
| `BE-EMAIL-026` | `POST /api/v1/auth/resend-verification` | Sends Hindi subject and body when the user's setting is 'hi'.                                               |
| `BE-EMAIL-027` | `POST /api/v1/auth/register`            | Sends Hindi email when no user setting but Accept-Language header prefers Hindi.                            |
| `BE-EMAIL-028` | `POST /api/v1/auth/register`            | Falls back to English when Accept-Language header names only unsupported languages.                         |
| `BE-EMAIL-029` | `POST /api/v1/auth/resend-verification` | Stored language setting takes precedence over Accept-Language header.                                       |
| `BE-EMAIL-030` | `POST /api/v1/auth/*`                   | Both English and Hindi emails contain the 6-digit code and link in text and html.                           |
| `BE-EMAIL-031` | `POST /api/v1/auth/resend-verification` | Sends Spanish subject and body when the user's setting is 'es'.                                             |
| `BE-EMAIL-032` | `POST /api/v1/auth/resend-verification` | Sends Bengali subject and body when the user's setting is 'bn'.                                             |
| `BE-EMAIL-033` | `POST /api/v1/auth/register`            | Accept-Language 'pt-BR' picks Portuguese for the verify email.                                              |
| `BE-EMAIL-034` | `POST /api/v1/auth/forgot-password`     | Sends Punjabi subject and body when the user's setting is 'pa'.                                             |

---

## 2. Catalog & Discovery

| Test ID           | Method / Scope                       | Description & Assertions                                                                                    |
| :---------------- | :----------------------------------- | :---------------------------------------------------------------------------------------------------------- |
| `BE-CATALOG-001`  | `GET /api/v1/healthz`                | Reports db, redis, piped and ffmpeg status plus the package version; 200 while the database is up.          |
| `BE-CATALOG-002`  | `GET /api/v1/healthz`                | Piped down is reported as `piped: down` but the check still returns 200.                                    |
| `BE-CATALOG-003`  | `GET /api/v1/discover/made-for-you`  | Returns empty item array for unauthenticated guests.                                                        |
| `BE-CATALOG-004`  | `GET /api/v1/search/suggestions`     | Proxies suggestion list from Piped upstream.                                                                |
| `BE-CATALOG-005`  | `GET /api/v1/search/suggestions`     | Validates missing query q parameter with 400 BAD_REQUEST.                                                   |
| `BE-CATALOG-006`  | `GET /api/v1/search?type=songs`      | Searches songs with filter mapping and cursor pagination.                                                   |
| `BE-CATALOG-007`  | `GET /api/v1/search?type=albums`     | Searches albums mapped to normalized album shape.                                                           |
| `BE-CATALOG-008`  | `GET /api/v1/search?type=artists`    | Searches artists mapped to normalized artist shape.                                                         |
| `BE-CATALOG-009`  | `GET /api/v1/search?type=playlists`  | Searches playlists mapped to album cards.                                                                   |
| `BE-CATALOG-010`  | `GET /api/v1/search?type=all`        | Aggregates multi-type search across songs, albums, artists, playlists.                                      |
| `BE-CATALOG-011`  | `GET /api/v1/search`                 | Handles cursor decode and forward pagination.                                                               |
| `BE-CATALOG-012`  | `GET /api/v1/search`                 | Validates missing q query parameter with 400 BAD_REQUEST.                                                   |
| `BE-CATALOG-013`  | `GET /api/v1/tracks/:id`             | Returns normalized track details with authenticated user favourite states.                                  |
| `BE-CATALOG-014`  | `GET /api/v1/tracks/:id`             | Handles guest requests with default user state flags.                                                       |
| `BE-CATALOG-015`  | `GET /api/v1/tracks/:id`             | Piped failing twice (5xx is retried once) gives 502 UPSTREAM_ERROR.                                         |
| `BE-CATALOG-015B` | `GET /api/v1/tracks/:id`             | Piped unreachable (connection refused) gives 502 UPSTREAM_UNAVAILABLE.                                      |
| `BE-CATALOG-016`  | `GET /api/v1/tracks/:id/peaks`       | Returns audio waveform peak levels array.                                                                   |
| `BE-CATALOG-017`  | `GET /api/v1/albums/:id`             | Returns normalized album details.                                                                           |
| `BE-CATALOG-018`  | `GET /api/v1/albums/:id/tracks`      | Returns track list inside playlist/album.                                                                   |
| `BE-CATALOG-019`  | `GET /api/v1/artists/:id`            | Returns artist channel metadata with following state.                                                       |
| `BE-CATALOG-020`  | `GET /api/v1/artists/:id/top-tracks` | Returns top tracks for artist channel.                                                                      |
| `BE-CATALOG-021`  | `GET /api/v1/artists/:id/albums`     | Returns albums list from artist channel tab.                                                                |
| `BE-CATALOG-022`  | `GET /api/v1/playlists/:id`          | Returns public playlist metadata.                                                                           |
| `BE-CATALOG-023`  | `GET /api/v1/tracks/:id/peaks`       | Keeps only real waveforms for good; a failed extraction (or an old cached placeholder) retries in an hour.  |
| `BE-CATALOG-024`  | `GET /api/v1/tracks/:id/related`     | Similar songs from the related list: songs only, no shorts or mixes, not the song itself, no repeats.       |
| `BE-BROWSE-001`   | `GET /api/v1/genres`                 | Lists the Indian and mood categories (Popular, Punjabi, Bhojpuri, Devotional…), each `{ id, name, query }`. |
| `BE-BROWSE-002`   | `GET /api/v1/genres`                 | "Top this year" searches for the current year.                                                              |
| `BE-CAT-EDGE-001` | `GET /api/v1/artists/:id/albums`     | Handles cursor pagination for artist channel releases.                                                      |
| `BE-CAT-EDGE-002` | `GET /api/v1/albums/:id/tracks`      | Handles cursor pagination for album tracks.                                                                 |
| `BE-CAT-EDGE-003` | `GET /api/v1/playlists/:id/tracks`   | Handles cursor pagination for playlist tracks.                                                              |

---

## 3. Streaming & Audio Relay

| Test ID             | Method / Scope                              | Description & Assertions                                       |
| :------------------ | :------------------------------------------ | :------------------------------------------------------------- |
| `BE-STREAM-001`     | `GET /api/v1/tracks/:id/stream`             | Returns signed stream relay URL with bitrate and expiration.   |
| `BE-STREAM-002`     | `GET /api/v1/tracks/:id/stream?quality=low` | Selects lowest bitrate audio tier.                             |
| `BE-STREAM-003`     | `GET /api/v1/tracks/:id/stream?format=mp4a` | Selects AAC format audio stream.                               |
| `BE-STREAM-004`     | `GET /api/v1/tracks/:id/stream`             | Returns 503 NO_AUDIO_STREAM if no streams available.           |
| `BE-STREAM-005`     | `GET /api/v1/stream/:token`                 | Streams audio chunks to client with content-type header.       |
| `BE-STREAM-006`     | `GET /api/v1/stream/:token`                 | Forwards Range request header and returns 206 Partial Content. |
| `BE-STREAM-007`     | `GET /api/v1/stream/:token`                 | Rejects tampered or invalid stream token with error.           |
| `BE-STREAM-MID-001` | `GET /api/v1/stream/:token`                 | Refreshes dead stream URL from upstream on mid-stream 403.     |
| `BE-STREAM-MID-002` | `GET /api/v1/stream/:token`                 | Returns 502 UPSTREAM_ERROR when media upstream errors out.     |

---

## 4. Lyrics & Overrides

| Test ID             | Method / Scope                           | Description & Assertions                                                                               |
| :------------------ | :--------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| `BE-LYRICS-001`     | `GET /api/v1/tracks/:id/lyrics`          | Fetches synchronized lyrics from LRCLIB provider.                                                      |
| `BE-LYRICS-002`     | `GET /api/v1/tracks/:id/lyrics`          | Returns plain unsynced lyrics when synced timestamps are absent.                                       |
| `BE-LYRICS-003`     | `GET /api/v1/tracks/:id/lyrics`          | Returns 404 NOT_FOUND when no lyrics exist.                                                            |
| `BE-LYRICS-005`     | `PATCH /api/v1/tracks/:id/lyrics/offset` | Updates user playback offset in milliseconds.                                                          |
| `BE-LYR-COV-001`    | `parseLrc`                               | Parses LRC string with offset tags and millisecond precision.                                          |
| `BE-LYR-COV-002`    | `LyricsResolver.resolve`                 | Resolves lyrics via LRCLIB search fuzzy matching.                                                      |
| `BE-LYR-COV-003`    | `LyricsResolver.resolve`                 | Null when LRCLIB has no match (no Genius link fallback).                                               |
| `BE-LYR-COV-004`    | `getDbLyricsOverride`                    | Handles undefined user id gracefully.                                                                  |
| `BE-LYR-COV-005`    | `LyricsResolver.resolve`                 | Throws LyricsUnavailableError when LRCLIB doesn't answer either lookup.                                |
| `BE-LYR-COV-006`    | `LyricsResolver.resolve`                 | Still answers (null) when only the exact lookup fails.                                                 |
| `BE-LYRICS-007`     | `GET /api/v1/tracks/:id/lyrics?script=`  | `script=latin` swaps Devanagari lyrics for the romanised LRCLIB version; no script keeps the original. |
| `BE-LYRICS-008`     | `GET /api/v1/tracks/:id/lyrics?script=`  | Lyrics already in the preferred script are served without searching LRCLIB again.                      |
| `BE-LYRICS-009`     | `GET /api/v1/tracks/:id/lyrics?script=`  | No version in that script: the original stays and the miss is cached (no second search).               |
| `BE-LYRICS-010`     | `GET /api/v1/tracks/:id/lyrics`          | The stored offset is applied to the lyrics served.                                                     |
| `BE-LYRICS-011`     | `GET /api/v1/tracks/:id/lyrics?script=`  | An unknown script is a 400; `original` behaves like no preference.                                     |
| `BE-LYRICS-012`     | `GET /api/v1/tracks/:id/lyrics?script=`  | A failing version search still serves the original lyrics.                                             |
| `BE-LYRICS-013`     | `GET /api/v1/tracks/:id/lyrics`          | 502 LYRICS_UNAVAILABLE when LRCLIB is down; nothing cached, so it finds lyrics once LRCLIB is back.    |
| `BE-LYRICS-014`     | `GET /api/v1/tracks/:id/lyrics`          | Found lyrics are kept in Postgres; after Redis is emptied LRCLIB is not asked again.                   |
| `BE-LYR-SCRIPT-001` | `isInScript`                             | Tells scripts apart by most of the letters; digits, timestamps and symbols don't count.                |
| `BE-LYR-SCRIPT-002` | `lyricsInScript`                         | Reads synced lines, else the plain text.                                                               |
| `BE-LYR-SCRIPT-003` | `resolveLyricsInScript`                  | Picks the synced candidate in that script, within 15s of the song's length.                            |
| `BE-LYR-SCRIPT-004` | `resolveLyricsInScript`                  | Null when no candidate is in that script; throws when LRCLIB fails.                                    |

---

## 5. User Personal Library & Preferences

| Test ID           | Method / Scope                                          | Description & Assertions                                                                                |
| :---------------- | :------------------------------------------------------ | :------------------------------------------------------------------------------------------------------ |
| `BE-ME-001`       | `GET /api/v1/me`                                        | Returns authenticated user profile.                                                                     |
| `BE-ME-002`       | `GET /api/v1/me/library/tracks`                         | Returns user favourited tracks sorted.                                                                  |
| `BE-ME-003`       | `GET /api/v1/me/library/albums`                         | Resolves user saved albums from catalog cache.                                                          |
| `BE-ME-004`       | `GET /api/v1/me/library/artists`                        | Resolves followed artists from channel cache.                                                           |
| `BE-LIBART-001`   | `GET /api/v1/me/library/artists`                        | Followed artists first, then artists of liked and playlisted songs by song count, each counted once.    |
| `BE-LIBART-002`   | `GET /api/v1/me/library/artists`                        | Unavailable songs, local songs and other users' playlists add no artists.                               |
| `BE-ME-005`       | `GET /api/v1/me/library/genres`                         | Returns library genres payload.                                                                         |
| `BE-ME-006`       | `GET /api/v1/me/favourites/tracks`                      | Returns favourited tracks list.                                                                         |
| `BE-ME-007`       | `PUT /api/v1/me/favourites/tracks/:id`                  | Adds track to favourites.                                                                               |
| `BE-ME-008`       | `DELETE /api/v1/me/favourites/tracks/:id`               | Removes track from favourites.                                                                          |
| `BE-ME-009`       | `GET /api/v1/me/favourites/albums`                      | Returns saved favourite albums.                                                                         |
| `BE-ME-010`       | `PUT /api/v1/me/favourites/albums/:id`                  | Adds album to favourites.                                                                               |
| `BE-ME-011`       | `DELETE /api/v1/me/favourites/albums/:id`               | Removes album from favourites.                                                                          |
| `BE-ME-013`       | `PUT /api/v1/me/following/artists/:id`                  | Follows an artist channel.                                                                              |
| `BE-ME-014`       | `DELETE /api/v1/me/following/artists/:id`               | Unfollows an artist channel.                                                                            |
| `BE-ME-015`       | `GET /api/v1/me/recently-played`                        | Returns hydrated play history.                                                                          |
| `BE-ME-016`       | `POST /api/v1/me/sync`                                  | Syncs play history events and favourites idempotently.                                                  |
| `BE-ME-017`       | `GET /api/v1/me/most-played`                            | Aggregates playback history counts.                                                                     |
| `BE-ME-018`       | `GET /api/v1/me/playlists`                              | Lists user created playlists with track counts.                                                         |
| `BE-ME-019`       | `POST /api/v1/me/playlists`                             | Creates new playlist with custom title and description.                                                 |
| `BE-ME-020`       | `GET /api/v1/me/playlists/:id`                          | Returns playlist details and track listing.                                                             |
| `BE-ME-021`       | `PATCH /api/v1/me/playlists/:id`                        | Updates playlist name and metadata.                                                                     |
| `BE-ME-022`       | `DELETE /api/v1/me/playlists/:id`                       | Deletes user playlist.                                                                                  |
| `BE-ME-023`       | `POST /api/v1/me/playlists/:id/tracks`                  | Adds tracks to playlist.                                                                                |
| `BE-ME-024`       | `DELETE /api/v1/me/playlists/:id/tracks`                | Removes track from playlist by ID.                                                                      |
| `BE-ME-025`       | `PATCH /api/v1/me/playlists/:id/tracks/order`           | Reorders tracks in playlist.                                                                            |
| `BE-ME-026`       | `GET /api/v1/me/settings`                               | Returns settings; defaults are eqPreset "Sonare", gapless true.                                         |
| `BE-ME-027`       | `PUT /api/v1/me/settings`                               | Updates user equalizer and streaming preferences.                                                       |
| `BE-ME-028`       | `GET /api/v1/me/player-state`                           | Restores persisted playback queue and position.                                                         |
| `BE-ME-029`       | `PUT /api/v1/me/player-state`                           | Saves current player state and queue.                                                                   |
| `BE-ME-030`       | `POST /api/v1/me/sync`                                  | Accepts a ~500 KB body of 1000 plays and stores 1000 history rows.                                      |
| `BE-ME-031`       | `PUT /api/v1/me/player-state`                           | Accepts a ~600 KB queue body.                                                                           |
| `BE-ME-032`       | `PUT /api/v1/me/settings`                               | Still rejects a ~200 KB body with 413 PAYLOAD_TOO_LARGE.                                                |
| `BE-ME-033`       | `GET /api/v1/me/favourites/ids`                         | Returns prefixed liked ids, newest first.                                                               |
| `BE-ME-034`       | `GET /api/v1/me/favourites/ids`                         | Excludes other users' favourites.                                                                       |
| `BE-ME-035`       | `GET /api/v1/me/favourites/ids`                         | Rejects a request without a token with 401.                                                             |
| `BE-ME-036`       | `GET /api/v1/me/favourites/tracks`                      | Stubs the row when Piped is down while `/me/recently-played` still returns 502.                         |
| `BE-ME-037`       | `GET /api/v1/me/playlists`                              | Lists playlists alphabetically (case-insensitive), then by creation.                                    |
| `BE-ME-038`       | `PATCH /api/v1/me/playlists/:id`                        | An empty description clears it to null.                                                                 |
| `BE-ME-039`       | `PATCH /api/v1/me/playlists/:id`                        | A missing description keeps the stored value.                                                           |
| `BE-ME-040`       | `POST /api/v1/me/playlists/:id/tracks`                  | Appends tracks at positions after the current maximum.                                                  |
| `BE-ME-041`       | `GET /api/v1/me/playlists/:id/tracks`                   | Every item carries an entryId (the playlist_tracks row id).                                             |
| `BE-ME-042`       | `DELETE /api/v1/me/playlists/:id/tracks`                | entryIds removes exactly that entry when two songs share an id.                                         |
| `BE-ME-043`       | `DELETE /api/v1/me/playlists/:id/tracks`                | Another user's entryId removes nothing from this playlist.                                              |
| `BE-ME-044`       | `PATCH /api/v1/me/playlists/:id/tracks/order`           | entryId moves that row when a device sends a stale from index.                                          |
| `BE-ME-045`       | `GET /api/v1/me/player-state`                           | Reports updatedAt in epoch ms, 0 when there is no row.                                                  |
| `BE-ME-046`       | `DELETE /api/v1/me/playlists/:id/tracks`                | Renumbers remaining entries 0..n-1 after a removal.                                                     |
| `BE-ME-047`       | `PATCH /api/v1/me`                                      | Changes the display name (trimmed); a blank one is refused.                                             |
| `BE-ME-048`       | `DELETE /api/v1/me`                                     | Needs the password; removes the account and its data; the old token is refused at once.                 |
| `BE-ME-049`       | `DELETE /api/v1/me`                                     | The admin account cannot be deleted from the apps.                                                      |
| `BE-ME-050`       | `PATCH/DELETE /api/v1/me`, `POST /auth/change-password` | An account deleted elsewhere gets 401, not a server error, while its user is still cached.              |
| `BE-ME-051`       | `GET /api/v1/me/library/tracks`                         | Lists liked and playlist songs once, newest add first; another device's local file is left out.         |
| `BE-ME-052`       | `GET /api/v1/me/library/tracks`                         | `filter=liked` leaves out songs that are only in playlists.                                             |
| `BE-ME-053`       | `GET /api/v1/me/library/tracks`                         | Sorts by title, artist, album, duration and plays from stored details; unknown ones go last.            |
| `BE-ME-054`       | `GET /api/v1/me/library/tracks`                         | Pages with `limit` and `cursor`; the last page has no nextCursor; a bad cursor is a 400.                |
| `BE-ME-055`       | `GET /api/v1/me/library/tracks`                         | Leaves out other users' playlists.                                                                      |
| `BE-ME-056`       | `DELETE /api/v1/me/favourites/tracks`                   | Removes exactly the listed ids and leaves the rest; `removed` count equals rows deleted.                |
| `BE-ME-057`       | `DELETE /api/v1/me/favourites/tracks`                   | Does not touch another user's rows with the same raw id.                                                |
| `BE-ME-058`       | `DELETE /api/v1/me/favourites/tracks`                   | Rejects an empty array and a 501-element array with 400 BAD_REQUEST.                                    |
| `BE-ME-059`       | `DELETE /api/v1/me/favourites/tracks`                   | Returns 401 UNAUTHORIZED when no token is provided.                                                     |
| `BE-ME-060`       | `GET /api/v1/me/not-played-lately`                      | Returns songs played at least twice whose newest play is > 30 days old with playCount and lastPlayedAt. |
| `BE-ME-061`       | `GET /api/v1/me/not-played-lately`                      | Excludes songs played only once, songs played within 30 days, and other users' plays.                   |
| `BE-ME-062`       | `GET /api/v1/me/not-played-lately`                      | Orders by most plays first, then longest-unplayed (oldest max playedAt) first.                          |
| `BE-ME-063`       | `GET /api/v1/me/not-played-lately`                      | Validates limit (default 20, 1..50; rejects 0, 51, non-numeric).                                        |
| `BE-ME-064`       | `GET /api/v1/me/not-played-lately`                      | Returns 502 UPSTREAM_UNAVAILABLE when Piped is down and track has no stored details.                    |
| `BE-ME-065`       | `GET /api/v1/me/not-played-lately`                      | Returns 401 UNAUTHORIZED when no token is provided.                                                     |
| `BE-ME-066`       | `DELETE /api/v1/me/history`                             | Deletes all caller's play history and cached AI recommendation (`ai:ymal:<userId>`).                    |
| `BE-ME-067`       | `DELETE /api/v1/me/history`                             | Leaves another user's play history and caller's favourites and playlists untouched.                     |
| `BE-ME-068`       | `DELETE /api/v1/me/history`                             | Causes recently-played and most-played to return empty lists after deletion.                            |
| `BE-ME-069`       | `DELETE /api/v1/me/history`                             | Returns 401 UNAUTHORIZED when no token is provided.                                                     |
| `BE-ME-070`       | `GET /api/v1/me/saved-playlists`                        | OLAK album shows only in /library/albums, PL playlist shows only in /saved-playlists with metadata.     |
| `BE-ME-071`       | `GET /api/v1/me/saved-playlists`                        | Orders playlists newest first and excludes another user's saved playlists.                              |
| `BE-ME-072`       | `GET /api/v1/me/saved-playlists`                        | Falls back to placeholder playlist object when Piped is unreachable and row has no meta.                |
| `BE-ME-073`       | `GET /api/v1/me/saved-playlists`                        | Returns 401 UNAUTHORIZED when no token is provided.                                                     |
| `BE-ME-074`       | `GET /api/v1/me/app-usage`                              | True once the account was used from an app (not web, not other accounts); 401 without a token.          |
| `BE-ME-075`       | `PUT /api/v1/me/settings`                               | PUT language 'hi' updates language and GET returns 'hi'.                                                |
| `BE-ME-076`       | `PUT /api/v1/me/settings`                               | PUT language null resets language to null.                                                              |
| `BE-ME-077`       | `PUT /api/v1/me/settings`                               | PUT unsupported language code rejects with 400 BAD_REQUEST.                                             |
| `BE-ME-078`       | `GET /api/v1/me/settings`                               | Returns language: null when user has no settings row.                                                   |
| `BE-ME-079`       | `PUT /api/v1/me/settings`                               | PUT theme 'vinyl' updates theme and GET returns 'vinyl'.                                                |
| `BE-ME-080`       | `PUT /api/v1/me/settings`                               | PUT unsupported theme 'neon' rejects with 400 BAD_REQUEST (Unsupported theme).                          |
| `BE-ME-081`       | `GET /api/v1/me/settings`                               | Returns theme 'dark' when user has no settings row.                                                     |
| `BE-ME-082`       | `PUT /api/v1/me/settings`                               | PUT of another field leaves the stored theme unchanged.                                                 |
| `BE-ME-083`       | `DELETE /api/v1/me`                                     | Its daily activity goes, buffered rows included; nothing is recorded under its id afterwards.           |
| `BE-ME-084`       | `DELETE /api/v1/me`                                     | Error reports stay but lose the user id, buffered and late ones included.                               |
| `BE-ME-085`       | `DELETE /api/v1/me`                                     | Its cached "You may like" goes; another account keeps its own.                                          |
| `BE-ME-086`       | `DELETE /api/v1/me`                                     | Waits for a telemetry flush that is already writing.                                                    |
| `BE-ME-087`       | `DELETE /api/v1/me`                                     | A failed deletion keeps the account and its activity, and it is still recorded.                         |
| `BE-ME-088`       | `GET/PUT/DELETE /me/queues`                             | Answer 401 when signed out.                                                                             |
| `BE-ME-089`       | `PUT /api/v1/me/queues/:id`                             | A saved queue comes back with its songs, song and second, newest first.                                 |
| `BE-ME-090`       | `PUT /api/v1/me/queues/:id`                             | Only the last 10 stay, whichever order they arrive in; other users' queues are untouched.               |
| `BE-ME-091`       | `PUT /api/v1/me/queues/:id`                             | The same list played again updates its entry and keeps its own name.                                    |
| `BE-ME-092`       | `PUT /api/v1/me/queues/:id`                             | An online queue sharing 8 of 10 songs replaces the older one; 7 of 10 is another queue.                 |
| `BE-ME-093`       | `PUT /api/v1/me/queues/:id`                             | A save older than the entry it matches changes nothing.                                                 |
| `BE-ME-094`       | `PUT /api/v1/me/queues/:id`                             | A time in the future counts as now.                                                                     |
| `BE-ME-095`       | `PUT /api/v1/me/queues/:id`                             | Unusable queues are refused with 400; a file's path is never stored.                                    |
| `BE-ME-096`       | `DELETE /api/v1/me/queues/:id`                          | Removes one, leaving the others and other accounts alone.                                               |
| `BE-ME-097`       | `PUT /api/v1/me/queues/:id`                             | Devices saving at once never leave more than 10.                                                        |
| `BE-ME-098`       | `DELETE /api/v1/me`                                     | Deletes the account's queues and what waits to be named.                                                |
| `BE-ME-099`       | `PUT /api/v1/me/queues/:id`                             | A very long playlist name is cut and a long id kept; neither is refused.                                |
| `BE-ME-EXTRA-001` | `GET /api/v1/me/playlists/:id`                          | Returns 404 for missing playlist.                                                                       |
| `BE-ME-EXTRA-002` | `PATCH /api/v1/me/playlists/:id`                        | Returns 404 when attempting to edit another user's playlist.                                            |
| `BE-ME-EXTRA-003` | `DELETE /api/v1/me/playlists/:id`                       | Returns 200 idempotently when playlist is not found.                                                    |
| `BE-ME-EXTRA-004` | `POST /api/v1/me/playlists`                             | Rejects empty playlist name with 400 PLAYLIST_NAME_MISSING.                                             |
| `BE-ME-EXTRA-005` | `POST /api/v1/me/playlists/:id/tracks`                  | Rejects non-array track IDs payload with 400 BAD_REQUEST.                                               |
| `BE-ME-EXTRA-006` | `PATCH /api/v1/me/playlists/:id/tracks/order`           | Rejects missing from/to reorder indices with 400 BAD_REQUEST.                                           |
| `BE-ME-EXTRA-008` | `GET /api/v1/me/new-releases`                           | Verifies new releases payload format.                                                                   |
| `BE-ME-BR-001`    | `PATCH /api/v1/me/playlists/:id`                        | Updates description when title is unchanged.                                                            |
| `BE-ME-BR-002`    | `PATCH /api/v1/me/playlists/:id/tracks/order`           | Returns 404 for non-existent playlist.                                                                  |
| `BE-ME-BR-003`    | `DELETE /api/v1/me/playlists/:id/tracks`                | Handles local track IDs removal.                                                                        |
| `BE-ME-BR2-001`   | `POST /api/v1/me/playlists/:id/tracks`                  | Adds local track format IDs to playlist.                                                                |
| `BE-EXP-001`      | `POST /api/v1/me/playlists`                             | Creates offline-kind playlists.                                                                         |
| `BE-EXP-002`      | `DELETE /api/v1/me/playlists/:id/tracks`                | Deletes tracks by numerical index position.                                                             |
| `BE-EXP-003`      | `DELETE /api/v1/me/playlists/:id/tracks`                | Returns 404 when modifying playlist owned by another user.                                              |
| `BE-EXP-004`      | `PUT /api/v1/me/settings`                               | Updates normalization, gapless, and offline settings.                                                   |
| `BE-EXP-005`      | `PUT /api/v1/me/settings`                               | Handles empty changes object gracefully.                                                                |
| `BE-EXP-006`      | `PUT /api/v1/me/settings`                               | Normalizes lossless quality setting to high.                                                            |
| `BE-EXP-007`      | `PUT /api/v1/me/player-state`                           | Handles shuffle and repeat modes.                                                                       |
| `BE-SETT-001`     | `PUT /api/v1/me/settings`                               | Updates download format preference.                                                                     |
| `BE-SETT-002`     | `PUT /api/v1/me/player-state`                           | Saves local trackRef player state.                                                                      |
| `BE-SYNC-001`     | `POST /api/v1/me/sync`                                  | Syncs multiple favourite items idempotently.                                                            |
| `BE-SYNC-002`     | `GET /api/v1/me/library/tracks`                         | Sorts tracks by title ascending and descending.                                                         |
| `BE-SYNC-003`     | `GET /api/v1/me/library/tracks`                         | Sorts tracks by playCount.                                                                              |

---

## 6. Admin Panel

| Test ID            | Method / Scope                         | Description & Assertions                                                 |
| :----------------- | :------------------------------------- | :----------------------------------------------------------------------- |
| `BE-ADMIN-001`     | `POST /api/v1/admin/login`             | Admin login returns JWT admin token.                                     |
| `BE-ADMIN-002`     | `POST /api/v1/admin/login`             | Rejects invalid admin credentials with 401 INVALID_CREDENTIALS.          |
| `BE-ADMIN-003`     | `POST /api/v1/admin/login`             | Rejects missing email or password with 400 BAD_REQUEST.                  |
| `BE-ADMIN-004`     | `GET /api/v1/admin/me`                 | Returns admin profile when authenticated.                                |
| `BE-ADMIN-005`     | `GET /api/v1/admin/me`                 | Rejects regular user access tokens with 401 UNAUTHORIZED.                |
| `BE-ADMIN-006`     | `POST /api/v1/admin/password`          | Changes admin password, bumps tokenVersion and invalidates old sessions. |
| `BE-ADMIN-007`     | `POST /api/v1/admin/password`          | Rejects incorrect current password with 400 WRONG_PASSWORD.              |
| `BE-ADMIN-008`     | `POST /api/v1/admin/login`             | Rejects an app account (role user) with 401 INVALID_CREDENTIALS.         |
| `BE-ADMIN-009`     | `POST /api/v1/auth/login`              | The app login refuses the admin account with 401.                        |
| `BE-ADMIN-010`     | `GET /api/v1/admin/analytics/overview` | User and new-user counts leave out admin accounts.                       |
| `BE-ADMIN-013`     | `GET /api/v1/admin/errors`             | Returns paginated error logs with totals and breakdown by source.        |
| `BE-ADMIN-014`     | `DELETE /api/v1/admin/errors/:id`      | Deletes specific error log entry.                                        |
| `BE-ADM-EXTRA-003` | `DELETE /api/v1/admin/errors/:id`      | Returns 404 for non-existent error ID.                                   |
| `BE-ADM-EXTRA-004` | `DELETE /api/v1/admin/errors/:id`      | Returns 400 for non-integer ID parameter.                                |
| `BE-ADM-EXTRA-005` | `GET /api/v1/admin/analytics/overview` | Accepts custom window days query parameter.                              |
| `BE-ADM-EXTRA-006` | `GET /api/v1/admin/analytics/requests` | Accepts custom window hours query parameter.                             |
| `BE-ADM-SEC-001`   | `POST /api/v1/admin/login`             | Enforces rate limiting lockout after 5 consecutive failures.             |
| `BE-ADM-SEC-002`   | `POST /api/v1/admin/password`          | Rejects new password identical to current password.                      |
| `BE-ADM-SEC-003`   | `POST /api/v1/admin/password`          | Rejects short new password (<8 characters).                              |
| `BE-ADM-SEC-004`   | `GET /api/v1/admin/errors`             | Filters error logs by source and text search query.                      |
| `BE-ADM-COV-002`   | `GET /api/v1/admin/analytics/overview` | Accepts timezone query parameter.                                        |
| `BE-ADM-BR-001`    | `requireAdmin` middleware              | Handles database errors during admin authentication.                     |

### App settings (Piped API URL)

| Test ID          | Method / Scope                           | Description & Assertions                                                    |
| :--------------- | :--------------------------------------- | :-------------------------------------------------------------------------- |
| `BE-ADM-SET-001` | `GET /api/v1/admin/settings`             | Rejects requests without admin token with 401 UNAUTHORIZED.                 |
| `BE-ADM-SET-002` | `GET /api/v1/admin/settings`             | Returns saved=null and effective equal to config env default.               |
| `BE-ADM-SET-003` | `PUT /api/v1/admin/settings`             | Saves pipedApiUrl in database and GET reflects the saved and effective URL. |
| `BE-ADM-SET-004` | `pipedApiUrl()` service                  | Returns DB value when set, and config.PIPED_API_URL when reset.             |
| `BE-ADM-SET-005` | `PUT /api/v1/admin/settings`             | Resetting with null restores effective URL to env default.                  |
| `BE-ADM-SET-006` | `PUT /api/v1/admin/settings`             | Rejects invalid URL scheme (ftp://) with 400 BAD_REQUEST.                   |
| `BE-ADM-SET-007` | `PUT /api/v1/admin/settings`             | Rejects non-URL string with 400 BAD_REQUEST.                                |
| `BE-ADM-SET-008` | `POST /api/v1/admin/settings/piped-test` | Tests reachable URL against /healthcheck, returning ok=true and elapsed ms. |
| `BE-ADM-SET-009` | `POST /api/v1/admin/settings/piped-test` | Tests closed port returning ok=false and error message with 200 status.     |
| `BE-ADM-SET-010` | `PUT /api/v1/admin/settings`             | Empty string in pipedApiUrl clears setting to null.                         |
| `BE-ADM-SET-011` | `PUT /api/v1/admin/settings`             | Trims URL and strips trailing slashes on save.                              |
| `BE-ADM-SET-012` | `PUT /api/v1/admin/settings`             | Rejects URL exceeding 2048 characters with 400 BAD_REQUEST.                 |
| `BE-ADM-SET-013` | `POST /api/v1/admin/settings/piped-test` | Handles testing URL with trailing slash properly.                           |
| `BE-ADM-SET-014` | `GET /api/v1/admin/settings`             | Returns defaults for youtubeClients and inAppYoutube.                       |
| `BE-ADM-SET-015` | `PUT /api/v1/admin/settings`             | Saves youtubeClients order and GET reflects it.                             |
| `BE-ADM-SET-016` | `PUT /api/v1/admin/settings`             | Resetting with null restores youtubeClients and inAppYoutube to defaults.   |
| `BE-ADM-SET-017` | `PUT /api/v1/admin/settings`             | Rejects unknown YouTube client name with 400 naming the name.               |
| `BE-ADM-SET-018` | `PUT /api/v1/admin/settings`             | Rejects duplicate YouTube clients with 400 BAD_REQUEST.                     |
| `BE-ADM-SET-019` | `PUT /api/v1/admin/settings`             | Rejects more than 5 YouTube clients with 400 BAD_REQUEST.                   |
| `BE-ADM-SET-020` | `PUT /api/v1/admin/settings`             | Partial update leaves untouched keys unmodified.                            |
| `BE-ADM-SET-021` | `PUT /api/v1/admin/settings`             | Empty body {} is rejected with 400 "Nothing to update".                     |
| `BE-ADM-SET-022` | `PUT /api/v1/admin/settings`             | Setting clients does not modify or overwrite pipedApiUrl.                   |
| `BE-ADM-SET-023` | `PUT /api/v1/admin/settings`             | Saves inAppYoutube boolean and GET reflects it.                             |
| `BE-ADM-SET-024` | `PUT /api/v1/admin/settings`             | Trims and uppercases YouTube client names on save.                          |

### App releases

| Test ID      | Method / Scope                      | Description & Assertions                                                                                                                    |
| :----------- | :---------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| `BE-REL-001` | `GET /api/v1/releases`              | Lists the latest GitHub release's fixed-name builds only (no emulator APK, no checksum files, no unfinished uploads), with GitHub's digest. |
| `BE-REL-002` | `GET /api/v1/releases`              | Asks GitHub once per 10 minutes, with `GITHUB_TOKEN` when set.                                                                              |
| `BE-REL-003` | `GET /api/v1/releases`              | No release yet is an empty list.                                                                                                            |
| `BE-REL-004` | `GET /api/v1/releases`              | GitHub failing: the last good list, or 502 UPSTREAM_UNAVAILABLE without one.                                                                |
| `BE-REL-005` | `GET /api/v1/releases/:id/download` | Redirects to the asset on GitHub; unknown, emulator and malformed ids are 404.                                                              |
| `BE-REL-007` | `toAppReleases`                     | The tag's leading `v` is dropped; an empty body means no notes.                                                                             |
| `BE-REL-008` | `GET /api/v1/releases`              | After a failure GitHub is left alone for 5 minutes (last good list served), then asked again.                                               |
| `BE-REL-009` | `toAppReleases`                     | Names without a version (releases up to v1.5.0) and the Windows -setup.exe are read; other files are left out.                              |

### Piped key (Tailscale Funnel)

| Test ID       | Method / Scope              | Description & Assertions                                                                                       |
| :------------ | :-------------------------- | :------------------------------------------------------------------------------------------------------------- |
| `BE-PKEY-001` | `pipedAuthHeaders`          | `X-Sonare-Key` only for Piped's host (any port), never googlevideo or ytimg; none without `PIPED_KEY`.         |
| `BE-PKEY-002` | `Piped.*`                   | API calls to Piped carry the key.                                                                              |
| `BE-PKEY-003` | `GET /api/v1/stream/:token` | The relay sends the key to the Piped proxy, not to googlevideo.                                                |
| `BE-PKEY-004` | `pipedMediaUrl`             | With `PIPED_LOCAL_PROXY_URL`, Piped's proxy urls (with `host=`) go to the local proxy; googlevideo urls don't. |
| `BE-PKEY-005` | `GET /api/v1/stream/:token` | With Funnel on, a local relay plays from the local proxy.                                                      |

### Piped hosts (phones running sonare-hostd)

| Test ID        | Method / Scope                       | Description & Assertions                                                                                                |
| :------------- | :----------------------------------- | :---------------------------------------------------------------------------------------------------------------------- |
| `BE-PHOST-001` | `signPipedHostRequest`               | Canonical `uuid\|action\|role\|api_url\|ts` and its HMAC match the published openssl test vector; uppercase hex is ok.  |
| `BE-PHOST-002` | `POST /api/v1/piped-hosts/register`  | A missing, wrong-key or tampered (`api_url` changed) signature gets 401 BAD_SIGNATURE and stores nothing.               |
| `BE-PHOST-003` | `POST /api/v1/piped-hosts/register`  | A ts not newer than the device's `last_ts` gets 401 REPLAYED; more than 5 minutes off either way 401 CLOCK_SKEW.        |
| `BE-PHOST-004` | `POST /api/v1/piped-hosts/register`  | Without `PIPED_KEY` every request gets 401 NO_PIPED_KEY.                                                                |
| `BE-PHOST-005` | `POST /api/v1/piped-hosts/register`  | `api_url` must be `https://sonare-host-<name>.<PIPED_HOSTS_TAILNET>` exactly (no port, path, http, other tailnet).      |
| `BE-PHOST-006` | `POST /api/v1/piped-hosts/*`         | Body action must match the route, claim carries role active, release role released; uuid lowercase; ts a number.        |
| `BE-PHOST-007` | `POST /api/v1/piped-hosts/claim`     | Register then claim: active at epoch 1, reply names it, row written (role, epoch, last_ts, network, status ok).         |
| `BE-PHOST-008` | `POST /api/v1/piped-hosts/claim`     | Each claim takes the next epoch; the previous active becomes released (handover) or standby (`mode: standby`).          |
| `BE-PHOST-009` | `POST /api/v1/piped-hosts/register`  | A phone that missed a handover and registers as active hears `superseded` and keeps its role; the active one `active`.  |
| `BE-PHOST-010` | `POST /api/v1/piped-hosts/*`         | Unknown device: claim/release answer `ok: false, you: unknown`; registering as active is taken back if nobody is.       |
| `BE-PHOST-011` | `POST /api/v1/piped-hosts/release`   | Release, or register as standby/released, steps the phone down and selection follows.                                   |
| `BE-PHOST-012` | `POST /api/v1/piped-hosts/*`         | Rate limited per address: the 31st request in a minute gets 429 with Retry-After.                                       |
| `BE-PHOST-013` | `loadPipedHosts`                     | Roles and epochs survive a reload; deleting the newest-epoch host never lets its epoch be handed out again.             |
| `BE-PHOST-014` | `pipedTargets`                       | Pin only; else healthy active, healthy standbys (unmetered first, then priority), env last; down/released left out.     |
| `BE-PHOST-015` | `runPipedHostChecks`                 | Checks non-released hosts with the key; a down host backs off (1, 2 min), is not checked early, and comes back.         |
| `BE-PHOST-016` | `markPipedHostDown`                  | Requests failing on a host already down don't push its next check further out.                                          |
| `BE-PHOST-017` | `GET /api/v1/healthz`                | `pipedHost` is the phone in use (`{ uuid, name }`), or `env`.                                                           |
| `BE-PHOST-018` | `/api/v1/admin/piped-hosts`          | Needs an admin token, not a user one.                                                                                   |
| `BE-PHOST-019` | `/api/v1/admin/piped-hosts`          | List with current host and epoch; PATCH priority and role (active: new epoch, old active standby); check; DELETE; 404.  |
| `BE-PHOST-020` | `Piped.*`                            | An unreachable active phone is marked down and the call goes to the standby, with the key; later calls skip it.         |
| `BE-PHOST-021` | `Piped.*`                            | A 502 with `X-Sonare-Host-Down: 1` fails over and marks down; a plain 502 retries the same host, which stays up.        |
| `BE-PHOST-022` | `Piped.*`                            | When the last Piped is unreachable too, the error is `unreachable` and names that URL.                                  |
| `BE-PHOST-023` | `GET /api/v1/stream/:token`          | A token from a phone that handed over plays from the current phone's :8443 proxy, with the key.                         |
| `BE-PHOST-024` | `pipedRelayUrl`                      | Only Funnel `:8443` urls with `host=` are rewritten; to env's proxy with no phone; `PIPED_LOCAL_PROXY_URL` env only.    |
| `BE-PHOST-025` | `GET /api/v1/stream/:token`          | An unreachable phone is marked down, the stream refreshed from the next Piped, and the fresh url plays.                 |
| `BE-PHOST-026` | `GET /api/v1/stream/:token`          | A host-down 502 from the proxy recovers the same way; a token with nothing to refresh gets 502, not 500.                |
| `BE-PHOST-027` | `GET /admin/piped-hosts/:uuid/live`  | Reads the phone's `/_sonare/status` with `X-Sonare-Key`; `{ live, fetchedAt, ms }`; admin only; unknown phone 404.      |
| `BE-PHOST-028` | `GET /admin/piped-hosts/:uuid/live`  | Unreachable or slow: 502 UPSTREAM_UNAVAILABLE; a 404 (old hostd), 403 or non-JSON: 502 UPSTREAM_ERROR; health kept.     |
| `BE-PHOST-029` | `POST …/:uuid/actions/:action`       | connect, disconnect, check and update are POSTed with the key; the phone's status and JSON (incl. 409) pass through.    |
| `BE-PHOST-030` | `POST …/:uuid/actions/:action`       | Unknown action 400, unknown phone 404, unreachable 502; the phone's 401 becomes 502; check waits 200 s, others 15 s.    |
| `BE-PHOST-031` | `POST …/:uuid/actions/:action`       | 20 actions a minute per admin, then 429 RATE_LIMITED with Retry-After; `/live` is not limited.                          |
| `BE-PHOST-032` | `pipedTargets` (PIPED_API_URL `off`) | Phones only: healthy phones, then phones marked down (active first, never released), and `none` with no phone.          |
| `BE-PHOST-033` | `markPipedHostAnswered`              | A request that gets through clears a phone marked down at once (memory and row); a Piped 404 leaves it down.            |
| `BE-PHOST-034` | `alertOnPipedChange`                 | Three failed checks send one Telegram message naming the phone and error; its return sends one more; a blip sends none. |
| `BE-PHOST-035` | `alertOnPipedChange`                 | Silent while a standby is healthy, with PIPED_API_URL set, or without the Telegram settings; no phone at all alerts.    |
| `BE-PHOST-036` | `alertOnPipedChange`                 | A restart mid-outage does not repeat the alert and still reports the return; a message Telegram refused is retried.     |

---

## 7. App Routes & Image Proxy

| Test ID         | Method / Scope                            | Description & Assertions                                                                   |
| :-------------- | :---------------------------------------- | :----------------------------------------------------------------------------------------- |
| `BE-APP-001`    | `GET /api/v1/trending`                    | Returns filtered trending music tracks.                                                    |
| `BE-APP-002`    | `GET /api/v1/tracks/:id/artwork`          | Redirects to standard track artwork thumbnail.                                             |
| `BE-APP-003`    | `GET /api/v1/tracks/:id/artwork?size=640` | Redirects to large artwork thumbnail.                                                      |
| `BE-APP-004`    | `GET /api/v1/albums/:id/artwork`          | Redirects to the album cover on the CDN, cacheable for a day.                              |
| `BE-APP-005`    | `GET /api/v1/artists/:id/artwork`         | Redirects to the artist avatar on the CDN, cacheable for a day.                            |
| `BE-APP-006`    | `GET /api/v1/image/:token`                | Proxies image buffer with headers from upstream.                                           |
| `BE-APP-007`    | `GET /api/v1/image/:token`                | Returns 502 when image upstream fails.                                                     |
| `BE-APP-008`    | `GET /api/v1/lyrics/search`               | Queries LRCLIB search endpoint.                                                            |
| `BE-APP-009`    | `GET /api/v1/lyrics/search`               | Rejects missing track parameter with 400 BAD_REQUEST.                                      |
| `BE-APP-010`    | Route Not Found                           | Returns 404 NOT_FOUND for unmatched endpoints.                                             |
| `BE-APP-011`    | `GET /api/v1/stream/:token`               | Handles 416 range past end with proper total size header.                                  |
| `BE-APP-012`    | `GET /api/v1/lyrics/search`               | 502 LYRICS_UNAVAILABLE when LRCLIB is down.                                                |
| `BE-APP-013`    | `GET /api/v1/image/:token`                | Fetches a Piped-proxied image straight from the CDN.                                       |
| `BE-APP-014`    | `GET /api/v1/playlists/:id/artwork`       | A missing cover answers 404 as a JSON `{error:{code,message}}` body.                       |
| `BE-CFG-001`    | `GET /api/v1/app-config`                  | Requires no auth and returns HTTP 200.                                                     |
| `BE-CFG-002`    | `GET /api/v1/app-config`                  | Returns default configuration values and updatedAt=0 when no settings row exists.          |
| `BE-CFG-003`    | `GET /api/v1/app-config`                  | Reflects admin changes to inAppYoutube and youtubeClients, with accurate updatedAt.        |
| `BE-CFG-004`    | `GET /api/v1/app-config`                  | Sets Cache-Control: public, max-age=60 header.                                             |
| `BE-ERR-001`    | `POST /api/v1/client-errors`              | Accepts crash report from web client.                                                      |
| `BE-ERR-002`    | `POST /api/v1/client-errors`              | Accepts warning report from linux client.                                                  |
| `BE-ERR-003`    | `POST /api/v1/client-errors`              | Rejects invalid source name with 400 BAD_REQUEST.                                          |
| `BE-ERR-004`    | `POST /api/v1/client-errors`              | Rejects missing error message with 400 BAD_REQUEST.                                        |
| `BE-ERR-005`    | `POST /api/v1/client-errors`              | Rejects excessive context keys (>20) with 400 BAD_REQUEST.                                 |
| `BE-ERR-BR-001` | Error handling                            | Handles invalid tokens returning 403 FORBIDDEN.                                            |
| `BE-RESIL-002`  | Stream range                              | Tests audio slice Range request header.                                                    |
| `BE-RESIL-003`  | Single stream                             | Tests track with single audio stream format.                                               |
| `BE-RESIL-006`  | Muxed stream                              | Tests fallback to muxed video stream.                                                      |
| `BE-RESIL-007`  | Dynamic albums                            | Tests search fallback when channel releases tab is absent.                                 |
| `BE-COVER-001`  | `GET /api/v1/albums/:id/artwork`          | A cover hint kept in Redis serves a small cover without asking Piped (survives a restart). |
| `BE-COVER-002`  | `GET /api/v1/search`                      | Album covers seen in search results are written to Redis.                                  |

---

## 8. Unit, Database, Normalization & Utility Suites

### IDs Helpers

| Test ID      | Description                                |
| :----------- | :----------------------------------------- |
| `BE-IDS-001` | Extracts YouTube ID from prefixed string.  |
| `BE-IDS-002` | Throws error when string lacks yt: prefix. |
| `BE-IDS-006` | Parses channel URL patterns.               |
| `BE-IDS-007` | Returns null for invalid channel URL.      |
| `BE-IDS-008` | Extracts artist ID from URL.               |
| `BE-IDS-009` | Extracts playlist list ID from URL.        |
| `BE-IDS-010` | Returns null when list param is absent.    |

### Data Normalization

| Test ID            | Description                                    |
| :----------------- | :--------------------------------------------- |
| `BE-NORM-001`      | Attaches user metadata fields to tracks.       |
| `BE-NORM-002`      | CDN image URL, as a JPEG.                      |
| `BE-NORM-003`      | Normalizes full Piped stream to track shape.   |
| `BE-NORM-004`      | Handles track with missing uploader.           |
| `BE-NORM-005`      | Converts search item to track shape.           |
| `BE-NORM-006`      | Converts search channel to artist shape.       |
| `BE-NORM-007`      | Converts search playlist to album shape.       |
| `BE-NORM-008`      | Normalizes channel tab album item.             |
| `BE-NORM-009`      | Normalizes channel object to artist view.      |
| `BE-NORM-010`      | Normalizes playlist object to full album view. |
| `BE-NORM-011`      | Looks up thumbnail cache.                      |
| `BE-NORM-HELP-001` | Handles null artist name fallback.             |
| `BE-NORM-HELP-002` | Handles unknown channel ID fallback.           |
| `BE-NORM-HELP-003` | Parses release year from description.          |
| `BE-NORM-HELP-004` | Credits top uploader in compilation albums.    |
| `BE-NORM-HELP-005` | Maps AAC and FLAC codec strings.               |

### Core Utilities

| Test ID            | Description                                                          |
| :----------------- | :------------------------------------------------------------------- |
| `BE-PURE-001`      | Signs and verifies stream token payload.                             |
| `BE-PURE-002`      | Rejects expired stream token.                                        |
| `BE-PURE-003`      | Rejects tampered stream token signature.                             |
| `BE-PURE-004`      | Rejects malformed token format.                                      |
| `BE-PURE-009`      | Parses LRC lyrics lines and timestamps.                              |
| `BE-PURE-010`      | Strips metadata tags from lyrics.                                    |
| `BE-ERR-CLASS-001` | BadRequestError instantiation.                                       |
| `BE-ERR-CLASS-002` | `NotFoundError` has 404/NOT_FOUND and a custom code.                 |
| `BE-ERR-CLASS-003` | NoAudioStreamError default message.                                  |
| `BE-ERR-CLASS-004` | `RateLimitedError` has 429/RATE_LIMITED and keeps the wait.          |
| `BE-ERR-CLASS-005` | UpstreamError default unreachable.                                   |
| `BE-ERR-CLASS-006` | `UnauthorizedError` has 401/UNAUTHORIZED.                            |
| `BE-ERR-CLASS-007` | `ForbiddenError` has 403/FORBIDDEN.                                  |
| `BE-ERR-CLASS-008` | `ConflictError` has 409/CONFLICT.                                    |
| `BE-ERR-CLASS-009` | `StreamTokenError`                                                   | Has status 403 and code FORBIDDEN. |
| `BE-ERR-CLASS-010` | errorHandler maps the 4xx typed errors to `{error:{code,message}}`.  |
| `BE-ERR-CLASS-011` | errorHandler sends Retry-After without a body retryAfter by default. |
| `BE-ERR-CLASS-012` | errorHandler adds retryAfter to the body when asked.                 |
| `BE-ERR-CLASS-013` | A `NotFoundError` is logged at info, never as an error.              |
| `BE-RATE-001`      | Rate limiter allows hits under limit.                                |
| `BE-RATE-002`      | Rate limiter blocks hits over limit.                                 |
| `BE-RATE-003`      | Rate limiter reset method.                                           |
| `BE-RATE-004`      | Rate limiter IP isolation.                                           |

### Concurrency helper

| Test ID           | Description                                 |
| :---------------- | :------------------------------------------ |
| `BE-MAPLIMIT-001` | Keeps the result order of the input array.  |
| `BE-MAPLIMIT-002` | Never runs more than `limit` calls at once. |
| `BE-MAPLIMIT-003` | Rejects when one of the calls rejects.      |

### Configuration

| Test ID         | Description                                                                           |
| :-------------- | :------------------------------------------------------------------------------------ |
| `BE-CONF-001`   | Parses TCP PostgreSQL URL.                                                            |
| `BE-CONF-002`   | Parses Unix socket PostgreSQL URL.                                                    |
| `BE-CONF-003`   | Parses URL with default port.                                                         |
| `BE-CONF-004`   | Validates environment variables schema.                                               |
| `BE-CONF-005`   | `assertProductionConfig` accepts a complete production config.                        |
| `BE-CONF-006`   | `assertProductionConfig` rejects the dev or a short JWT_SECRET in production.         |
| `BE-CONF-007`   | `assertProductionConfig` rejects a missing RESEND_API_KEY in production.              |
| `BE-CONF-008`   | `assertProductionConfig` rejects a non-https APP_URL in production.                   |
| `BE-CONF-009`   | `assertProductionConfig` skips all checks outside production.                         |
| `BE-CONF-010`   | `parseTrustProxy` maps TRUST_PROXY to Express's `trust proxy` value.                  |
| `BE-MAIL-001`   | `verifyEmailMessage` has the subject, the code and the link in text and html.         |
| `BE-MAIL-002`   | `resetPasswordMessage` has the subject, the code and the link in text and html.       |
| `BE-MAIL-003`   | With `RESEND_API_KEY`, mail is posted to Resend's API with the bearer key.            |
| `BE-MAIL-004`   | A Resend refusal throws MAIL_FAILED with Resend's answer as the cause, never the key. |
| `BE-MAIL-005`   | Without a Resend key nothing is sent and it throws MAIL_UNAVAILABLE.                  |
| `BE-MAIL-006`   | verifyEmailMessage in Hindi includes the code, the link, and lang="hi".               |
| `BE-MAIL-007`   | resetPasswordMessage in Hindi includes the code, the link, and lang="hi".             |
| `BE-MAIL-008`   | parseAcceptLanguage picks the highest-q supported language, ignoring the rest.        |
| `BE-LOGGER-001` | Only failed requests are logged: 5xx/thrown as errors, 4xx as warnings.               |

### Upstream Clients

| Test ID              | Description                                             |
| :------------------- | :------------------------------------------------------ |
| `BE-UPS-001`         | Piped search client.                                    |
| `BE-UPS-002`         | Piped search nextpage client.                           |
| `BE-UPS-003`         | Piped getStream client.                                 |
| `BE-UPS-004`         | Piped playlist client.                                  |
| `BE-UPS-005`         | Piped channel client.                                   |
| `BE-UPS-006`         | Piped suggestions client.                               |
| `BE-UPS-007`         | Piped upstream 500 error handling.                      |
| `BE-UPS-008`         | Piped upstream network connection failure.              |
| `BE-UPS-009`         | Lrclib get lyrics happy path.                           |
| `BE-UPS-010`         | Lrclib get lyrics 404 clean handling.                   |
| `BE-UPS-011`         | Lrclib search endpoint.                                 |
| `BE-UPS-012`         | Unplayable video: 404 CONTENT_UNAVAILABLE, not retried. |
| `BE-UPS-013`         | Connect timeout on every address is unreachable.        |
| `BE-PIPED-EXTRA-001` | Piped trending with custom region.                      |
| `BE-PIPED-EXTRA-002` | Piped playlist nextpage pagination.                     |

### Cache Layer

| Test ID            | Description                                                                   |
| :----------------- | :---------------------------------------------------------------------------- |
| `BE-CACHE-001`     | CachedPiped stream caching.                                                   |
| `BE-CACHE-002`     | CachedPiped playlist caching.                                                 |
| `BE-CACHE-003`     | CachedPiped channel caching.                                                  |
| `BE-CACHE-004`     | PermanentCache lyrics storage and retrieval.                                  |
| `BE-CACHE-005`     | PermanentCache peaks storage and retrieval.                                   |
| `BE-CACHE-006`     | streamTtl caps the cache at the urls' expiry.                                 |
| `BE-CACHE-007`     | a waveform is stored as one byte per bar and read back within 1/255.          |
| `BE-CACHE-008`     | the prune drops expired "no lyrics" answers and the oldest rows past the cap. |
| `BE-CACHE-009`     | a "no lyrics" answer for a script is kept until it expires.                   |
| `BE-CACHE-DEG-002` | CachedPiped trending method export.                                           |

### Telemetry & Logging

| Test ID            | Description                                       |
| :----------------- | :------------------------------------------------ |
| `BE-TELEM-001`     | Extracts client name from X-Sonare-Client header. |
| `BE-TELEM-002`     | Aggregates repeated errors in burst buffer.       |
| `BE-TELEM-003`     | Flushes error buffer to PostgreSQL.               |
| `BE-TELEM-COV-001` | Handles long error message truncation.            |
| `BE-TELEM-COV-002` | Idempotent telemetry worker startup.              |
| `BE-TELEM-004`     | Percentile estimation from duration histogram.    |

### Keep-alive

| Test ID       | Description                                                                                                 |
| :------------ | :---------------------------------------------------------------------------------------------------------- |
| `BE-KEEP-001` | Pings KEEP_ALIVE_URL, else RENDER_EXTERNAL_URL; `off` or neither set means no ping.                         |
| `BE-KEEP-002` | Pings only after the idle time, then waits the idle time again.                                             |
| `BE-KEEP-003` | A failed ping (5xx or network error) is tried again on the next tick and logged once.                       |
| `BE-KEEP-004` | `GET /api/v1/ping` answers ok, isn't written to the request stats and isn't activity; any other request is. |

### Analytics Storage & Recording

| Test ID      | Description                                                                                  |
| :----------- | :------------------------------------------------------------------------------------------- |
| `BE-ANL-001` | Signed-in request writes one user row per day per client; two requests still write one.      |
| `BE-ANL-002` | Guest request with a valid install header writes a guest row.                                |
| `BE-ANL-003` | Invalid install header writes no activity row.                                               |
| `BE-ANL-004` | Signed-in request with an install id stores it in the install column.                        |
| `BE-ANL-005` | API usage counts, status classes, max latency and histogram are recorded after flush.        |
| `BE-ANL-006` | OPTIONS and admin requests are not counted in api usage or activity.                         |
| `BE-ANL-007` | POST /api/v1/auth/register stores signup_client from X-Sonare-Client header.                 |
| `BE-ANL-008` | Retention prune drops activity_daily older than 400 days and api_usage older than 90.        |
| `BE-ANL-009` | Migration 0017 backfill logic correctly transforms request_logs rows.                        |
| `BE-ANL-010` | Fifty requests from one signed-in user with an install id yield one row with install stored. |
| `BE-ANL-011` | Flush of >500 keys issues one multi-row statement per chunk of 500.                          |
| `BE-ANL-012` | In-memory activity deduplication Set resets on new local day in ANALYTICS_TIME_ZONE.         |
| `BE-ANL-013` | GET /analytics/overview returns totals, active DAU/WAU/MAU, and daily series.                |
| `BE-ANL-014` | GET /analytics/overview groups signups by client.                                            |
| `BE-ANL-015` | GET /analytics/requests returns histogram-derived p50/p95, routes avg, and statusClasses.    |
| `BE-ANL-016` | Client errors endpoint and admin filter accept windows source.                               |

### Database & Schema

| Test ID            | Description                                        |
| :----------------- | :------------------------------------------------- |
| `BE-DB-002`        | Refresh tokens table cascading delete.             |
| `BE-DB-003`        | Favourite tracks table operations.                 |
| `BE-DB-004`        | Favourite albums table operations.                 |
| `BE-DB-005`        | Artist follows table operations.                   |
| `BE-DB-006`        | Play history recording and count aggregation.      |
| `BE-DB-007`        | Playlist and playlist_tracks ordering.             |
| `BE-DB-008`        | User settings persistence.                         |
| `BE-DB-009`        | Player state persistence.                          |
| `BE-DB-010`        | Lyrics overrides storage.                          |
| `BE-DB-011`        | Admin row in users: role and token version.        |
| `BE-DB-012`        | Error logs table insert.                           |
| `BE-DB-013`        | Activity daily and API usage hourly table inserts. |
| `BE-DB-015`        | getUserTrackDataMap batching.                      |
| `BE-DB-016`        | hydrateTracks formatting.                          |
| `BE-DB-VERIFY-001` | Verifies database connection check.                |
| `BE-HYDR-001`      | Empty tracks hydration.                            |
| `BE-HYDR-002`      | Local track hydration.                             |
| `BE-HYDR-003`      | Guest track fields default values.                 |
| `BE-HYDR-004`      | Empty map handling.                                |
| `BE-HYDR-005`      | Undefined user map handling.                       |

### Admin Auth

| Test ID          | Description                               |
| :--------------- | :---------------------------------------- |
| `BE-ADMAUTH-001` | Admin JWT token signing and verification. |

### YouTube image urls

| Test ID        | Description                                                             |
| :------------- | :---------------------------------------------------------------------- |
| `BE-YTIMG-001` | directImageUrl turns Piped-proxied thumbnails and covers into CDN urls. |
| `BE-YTIMG-002` | directImageUrl keeps a signed cover query byte-for-byte.                |
| `BE-YTIMG-003` | directImageUrl leaves other urls alone; ytThumbUrl builds i.ytimg urls. |

## 9. Request validation

Every body and query is checked with zod (`src/validation.ts`); a bad request gets 400 `BAD_REQUEST`
with the first problem as the message, and nothing is written.

| Test ID      | Method / Scope                                | Description & Assertions                                                                             |
| :----------- | :-------------------------------------------- | :--------------------------------------------------------------------------------------------------- |
| `BE-VAL-001` | `POST /api/v1/me/playlists`                   | Name over 100 characters → 400 PLAYLIST_NAME_TOO_LONG with the English message; no playlist created. |
| `BE-VAL-002` | `PATCH /api/v1/me/playlists/:id`              | Description over 500 characters → 400; stored description unchanged.                                 |
| `BE-VAL-003` | `POST /api/v1/me/playlists/:id/tracks`        | An empty track id → 400; no tracks added.                                                            |
| `BE-VAL-004` | `DELETE /api/v1/me/playlists/:id/tracks`      | Negative index → 400; the playlist keeps its track.                                                  |
| `BE-VAL-005` | `PATCH /api/v1/me/playlists/:id/tracks/order` | Non-numeric `from` → 400.                                                                            |
| `BE-VAL-006` | `PUT /api/v1/me/settings`                     | Unknown `streamQuality` → 400; the stored value stays.                                               |
| `BE-VAL-007` | `PUT /api/v1/me/player-state`                 | Unknown `repeat` mode → 400; no state row written.                                                   |
| `BE-VAL-008` | `POST /api/v1/me/sync`                        | A play without `at` → 400; none of the plays recorded.                                               |
| `BE-VAL-009` | `GET /api/v1/me/recently-played`              | Non-numeric `limit` → 400.                                                                           |
| `BE-VAL-010` | `GET /api/v1/me/library/tracks`               | Unknown `sort` → 400.                                                                                |
| `BE-VAL-011` | `GET /api/v1/me/most-played`                  | `limit=0` → 400 "Must be at least 1".                                                                |
| `BE-VAL-013` | `PATCH /api/v1/tracks/:id/lyrics/offset`      | Non-numeric `offsetMs` → 400 "offsetMs must be a number".                                            |
| `BE-VAL-014` | `GET /api/v1/tracks/:id/lyrics`               | Unknown `prefer` → 400.                                                                              |
| `BE-VAL-015` | `GET /api/v1/search`                          | Unknown `type` → 400.                                                                                |
| `BE-VAL-016` | `GET /api/v1/search`                          | `q` over 200 characters → 400 with the length message.                                               |
| `BE-VAL-017` | `GET /api/v1/search/suggestions`              | Blank `q` → 400 "Missing query parameter: q".                                                        |
| `BE-VAL-018` | `GET /api/v1/trending`                        | `limit=500` → 400 "Must be at most 100".                                                             |
| `BE-VAL-019` | `GET /api/v1/trending`                        | `region=India` → 400 "region must be a two-letter country code".                                     |
| `BE-VAL-020` | `POST /api/v1/auth/logout`                    | Non-string `refreshToken` → 400.                                                                     |

---

## 10. Catalog Metadata (Phase B2)

| Test ID       | Method / Scope                             | Description & Assertions                                                                                           |
| :------------ | :----------------------------------------- | :----------------------------------------------------------------------------------------------------------------- |
| `BE-META-001` | `PUT /api/v1/me/favourites/tracks/:id`     | Accepts optional `meta` body; stores `TrackMeta` in `favourite_tracks.meta`.                                       |
| `BE-META-002` | `PUT /api/v1/me/favourites/tracks/:id`     | Invalid `meta` is stored as null; valid meta overwrites previous.                                                  |
| `BE-META-003` | `PUT /api/v1/me/favourites/albums/:id`     | Accepts optional `meta` body; stores `AlbumMeta` in `favourite_albums.meta`.                                       |
| `BE-META-004` | `PUT /api/v1/me/following/artists/:id`     | Accepts optional `meta` body; stores `ArtistMeta` in `artist_follows.meta`.                                        |
| `BE-META-005` | `POST /api/v1/me/playlists/:id/tracks`     | Accepts `metas` map keyed by track ID; stores `TrackMeta` in `playlist_tracks.meta`.                               |
| `BE-META-006` | `POST /api/v1/me/sync`                     | Accepts optional `meta` on favourite items; stores and persists across sync.                                       |
| `BE-META-007` | `GET /api/v1/me/library/tracks`            | Hydrates tracks using `row.meta` → `catalog_items` → Piped read order; metadata stored in row wins.                |
| `BE-META-008` | `GET /api/v1/me/favourites/tracks`         | Falls back to `catalog_items` when row `meta` is null; still works when Piped is unreachable.                      |
| `BE-META-009` | `GET /api/v1/tracks/:id`                   | Remembers `TrackMeta` to `catalog_items` on first fetch; future reads use cached data.                             |
| `BE-META-010` | `GET /api/v1/albums/:id`                   | Remembers `AlbumMeta` to `catalog_items` on first fetch; future reads use cached data.                             |
| `BE-META-011` | `GET /api/v1/artists/:id`                  | Remembers `ArtistMeta` to `catalog_items` on first fetch; future reads use cached data.                            |
| `BE-META-012` | `GET /api/v1/tracks/:id/lyrics`            | Accepts `title`, `artist`, `durationMs` query params; skips Piped stream lookup when provided.                     |
| `BE-META-013` | `GET /api/v1/tracks/:id/lyrics`            | When `title` and `artist` present, still searches preferred script without Piped round-trip.                       |
| `BE-META-014` | `GET /api/v1/tracks/:id/lyrics`            | Returns 404 when lyrics not found even with provided metadata.                                                     |
| `BE-META-015` | `catalogMeta.parseTrackMeta`               | Validates all required fields; rejects missing `title`/`artist`/`artistId`/`durationMs`.                           |
| `BE-META-016` | `catalogMeta.parseTrackMeta`               | Accepts optional `album`, `albumId`, `thumbnail`; drops invalid thumbnails without rejecting parent.               |
| `BE-META-017` | `catalogMeta.parseAlbumMeta`               | Validates required fields; accepts optional `year`, `trackCount`, `thumbnail`.                                     |
| `BE-META-018` | `catalogMeta.parseArtistMeta`              | Validates required `name`; accepts optional `thumbnail`, `monthlyListeners`.                                       |
| `BE-META-019` | `catalogMeta.rememberCatalogItem`          | Stores under the raw YouTube ID; `getCatalogItems` finds it by raw or `yt:` id.                                    |
| `BE-META-021` | `GET /api/v1/me/recently-played`           | Uses row metadata for hydration; still works with missing Piped.                                                   |
| `BE-META-022` | `GET /api/v1/me/most-played`               | Falls back to `catalog_items` or Piped when aggregated play data lacks row meta.                                   |
| `BE-META-023` | `GET /api/v1/me/playlists/:id/tracks`      | Hydrates using row metadata; no Piped call needed if metadata exists.                                              |
| `BE-META-024` | Thumbnail validation                       | Only accepts `/api/v1/...` URLs and `https://` URLs for `ytimg.com`, `googleusercontent.com`, `ggpht.com`.         |
| `BE-META-025` | `PUT /api/v1/me/favourites/tracks/:id`     | Idempotent update: repeated calls with same ID do not create duplicates; updates `addedAt` and `meta`.             |
| `BE-META-026` | `PUT /api/v1/me/favourites/albums/:id`     | Idempotent update: repeated calls with same album ID do not create duplicates.                                     |
| `BE-META-027` | `PUT /api/v1/me/following/artists/:id`     | Idempotent update: repeated calls with same artist ID do not create duplicates.                                    |
| `BE-META-028` | `SECURITY: catalog_items protection`       | Client-supplied metadata is saved to user row meta only; never written to shared `catalog_items`.                  |
| `BE-META-029` | `ISOLATION: user metadata boundary`        | User-customized track metadata is never leaked or visible to other users; other users fetch from Piped / catalog.  |
| `BE-META-030` | `GET /api/v1/me/library/{albums,artists}`  | Offline resilience: returns stored library items without error when Piped is offline.                              |
| `BE-META-031` | `Hydration normalized track shape`         | Tracks hydrated from metadata have identical fields to `normalizeStreamToTrack` (`durationMs: null`, null codecs). |
| `BE-META-032` | `Artist ID prefix preservation`            | Empty `artistId` remains empty string without double-prefixing or corruption to `yt:unknown`.                      |
| `BE-META-033` | `GET /api/v1/tracks/:id/lyrics`            | Client metadata cache isolation: wrong client title does not pollute plain request cache.                          |
| `BE-META-034` | `GET /api/v1/tracks/:id/lyrics`            | Server catalog precedence: server-known track metadata in `catalog_items` overrides client query params.           |
| `BE-META-035` | `POST /api/v1/me/sync` plays with `meta`   | Synced plays keep the app's metadata; recently- and most-played (newest snapshot) hydrate from it without Piped.   |
| `BE-PEAK-001` | `placeholderPeaks` pinned literal          | Matches pinned literal array for yt:NJAv_7lHUIU with 8 bars.                                                       |
| `BE-PEAK-002` | `placeholderPeaks` deterministic bounds    | Generates bounded values in [0.3, 1] deterministically across multiple calls.                                      |
| `BE-PEAK-003` | `resamplePeaks` downsample max-pooling     | Max-pooling over window when shrinking peaks array.                                                                |
| `BE-PEAK-004` | `resamplePeaks` upsample linear interp     | Linear interpolation when expanding peaks array.                                                                   |
| `BE-PEAK-005` | `resamplePeaks` edge cases                 | Handles empty array, zero bars, negative bars, same length, and single element arrays safely.                      |
| `BE-PEAK-006` | `GET /api/v1/tracks/:id/peaks` uncached    | Returns placeholder:true and makes zero Piped/upstream/ffmpeg calls.                                               |
| `BE-PEAK-007` | `PUT /api/v1/tracks/:id/peaks` upload      | Stores canonical 150 bars waveform in permanent cache; subsequent GET returns resampled 76 bars with max-pooling.  |
| `BE-PEAK-008` | `PUT /api/v1/tracks/:id/peaks` idempotency | Second PUT returns stored:false and first uploaded waveform remains unchanged (first upload wins).                 |
| `BE-PEAK-009` | `PUT /api/v1/tracks/:id/peaks` auth        | Requires authentication; returns 401 when unauthenticated.                                                         |
| `BE-PEAK-010` | `PUT /api/v1/tracks/:id/peaks` validation  | Rejects invalid bodies (149/151 bars, NaN, >1, <0, missing) with 400 Bad Request.                                  |
| `BE-PEAK-011` | `GET /api/v1/tracks/:id/peaks` pinned      | GET with ?bars=8 returns pinned placeholder literal and placeholder:true.                                          |
| `BE-PEAK-012` | `GET /api/v1/tracks/:id/peaks` kept        | A stored waveform outlives Redis (Postgres, one byte per bar); first upload still wins.                            |

## 11. AI features and storage caps

| ID           | File                                    | Checks                                                                                        |
| ------------ | --------------------------------------- | --------------------------------------------------------------------------------------------- |
| `BE-AI-001`  | `test/unit/aiLlm.test.ts`               | backoff grows 2, 5, 15, 30, 60 min and stays at 60                                            |
| `BE-AI-002`  | `test/unit/aiLlm.test.ts`               | requestedWaitMs reads Retry-After, X-RateLimit-Reset and Google retryDelay                    |
| `BE-AI-003`  | `test/unit/aiLlm.test.ts`               | errorMessage finds the provider's message in its usual shapes                                 |
| `BE-AI-004`  | `test/unit/aiLlm.test.ts`               | parseJsonObject takes the object out of fences and chatter, else null                         |
| `BE-AI-005`  | `test/integration/aiProviders.test.ts`  | providers from the environment are added once; one deleted stays deleted                      |
| `BE-AI-006`  | `test/integration/aiProviders.test.ts`  | a 429 marks the first provider down until its Retry-After, and the second answers             |
| `BE-AI-007`  | `test/integration/aiProviders.test.ts`  | a rejected key is down for an hour; a 400 or an unusable answer moves on without marking down |
| `BE-AI-008`  | `test/integration/aiProviders.test.ts`  | an answer brings a down provider back; the backoff grows with each failure                    |
| `BE-AI-009`  | `test/integration/aiProviders.test.ts`  | none answering, none set up, or all disabled: AiUnavailableError                              |
| `BE-AI-010`  | `test/integration/aiProviders.test.ts`  | GET /app-config says whether AI is available                                                  |
| `BE-AI-011`  | `test/integration/aiProviders.test.ts`  | every call is counted per day, provider and feature, with its tokens                          |
| `BE-AI-012`  | `test/integration/aiProviders.test.ts`  | isCheckDue: unknown, down past its retry, and ok-but-stale are due; disabled never            |
| `BE-AI-013`  | `test/integration/aiProviders.test.ts`  | runDueAiChecks checks only the due ones and counts them as health usage                       |
| `BE-AI-014`  | `test/integration/aiProviders.test.ts`  | a check refused with 400 (a wrong model, say) marks the provider down for an hour             |
| `BE-AI-015`  | `test/integration/aiRoutes.test.ts`     | the signed-in AI routes answer 401 when signed out                                            |
| `BE-AI-016`  | `test/integration/aiRoutes.test.ts`     | with no provider answering they answer 503 AI_UNAVAILABLE                                     |
| `BE-AI-017`  | `test/integration/aiRoutes.test.ts`     | you-may-like with fewer than 5 plays answers no picks without asking the AI                   |
| `BE-AI-018`  | `test/integration/aiRoutes.test.ts`     | you-may-like sends the listening history, drops listed and repeated songs, and caches         |
| `BE-AI-019`  | `test/integration/aiRoutes.test.ts`     | search plans are deduped, capped at 4, and cached for everyone by the request text            |
| `BE-AI-020`  | `test/integration/aiRoutes.test.ts`     | a playlist draft is validated, deduped, and needs 3 songs (else the next provider is asked)   |
| `BE-AI-021`  | `test/integration/aiRoutes.test.ts`     | playlists are limited to 10 an hour per user                                                  |
| `BE-AI-022`  | `test/integration/aiRoutes.test.ts`     | /ai/titles answers stored fixes at once, queues the rest, and the worker fills them in        |
| `BE-AI-023`  | `test/integration/aiRoutes.test.ts`     | /ai/titles validates its input and never answers 503 when AI is down                          |
| `BE-AI-024`  | `test/integration/aiRoutes.test.ts`     | a provider that answers then gets marked ok, and its latency is kept                          |
| `BE-AI-025`  | `test/integration/adminAi.test.ts`      | the AI admin routes need an admin token, not a user one                                       |
| `BE-AI-026`  | `test/integration/adminAi.test.ts`      | adding a provider never returns its key, and checks it right away                             |
| `BE-AI-027`  | `test/integration/adminAi.test.ts`      | adding validates the fields                                                                   |
| `BE-AI-028`  | `test/integration/adminAi.test.ts`      | editing a name keeps the key and status; a new key resets it to unknown and re-checks         |
| `BE-AI-029`  | `test/integration/adminAi.test.ts`      | disabling hides AI when it was the only provider; enabling checks it again                    |
| `BE-AI-030`  | `test/integration/adminAi.test.ts`      | Check now reports the result and the provider; unknown ids are 404                            |
| `BE-AI-031`  | `test/integration/adminAi.test.ts`      | providers are reordered with every id once, and deleted                                       |
| `BE-AI-032`  | `test/integration/adminAi.test.ts`      | /admin/analytics/ai sums calls and tokens by provider, feature and day                        |
| `BE-AI-033`  | `test/integration/aiRoutes.test.ts`     | /ai/titles with wait: true resolves missing fixes immediately, stores them, and returns them  |
| `BE-AI-034`  | `test/integration/aiRoutes.test.ts`     | /ai/titles with wait: true falls back to known fixes without 503 when AI is unavailable       |
| `BE-AI-035`  | `test/integration/aiRoutes.test.ts`     | /ai/titles with wait: true limits calls to 20 per 10 minutes per user or IP                   |
| `BE-AI-036`  | `test/integration/aiRoutes.test.ts`     | prompt includes long format rules (series name, episode, speaker, max length)                 |
| `BE-AI-037`  | `test/integration/aiRoutes.test.ts`     | you-may-like is not cached when its plays were deleted while the AI answered                  |
| `BE-AI-038`  | `test/integration/recentQueues.test.ts` | waiting queues are named in one call, in their owner's language, with nothing personal sent   |
| `BE-AI-039`  | `test/integration/recentQueues.test.ts` | a queue name that is too long, empty or already taken is not used                             |
| `BE-AI-040`  | `test/integration/recentQueues.test.ts` | the AI name stays while half the songs do, then the queue is named again                      |
| `BE-AI-041`  | `test/integration/recentQueues.test.ts` | with every provider failing the stand-in name stays, and listing the queues asks again        |
| `BE-AI-042`  | `test/integration/recentQueues.test.ts` | a queue removed or saved again while the AI answered does not get that name                   |
| `BE-AI-043`  | `test/integration/recentQueues.test.ts` | after three answers without a usable name, listing asks again only hours later                |
| `BE-CAP-001` | `test/integration/storageCaps.test.ts`  | prunePlayHistory keeps each user’s newest plays only                                          |
| `BE-CAP-002` | `test/integration/storageCaps.test.ts`  | a sync that goes past 1000 plays drops that user’s oldest                                     |
| `BE-CAP-003` | `test/integration/storageCaps.test.ts`  | pruneCatalogItems keeps the most recently written rows                                        |
| `BE-CAP-004` | `test/integration/storageCaps.test.ts`  | activity_daily retention is 400 days and api_usage_hourly is 90 days                          |
