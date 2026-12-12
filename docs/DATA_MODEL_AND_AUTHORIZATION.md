# ELUDA Data Model and Authorization

**Status:** Approved design (owner decisions, 2026-10-29). Implemented so far: identity tables, onboarding, profile, photo pipeline, publish, rate limiter, and migrations through `rate_limit_counters` (applied to the Eluda dev project). Not yet implemented: conversations/messaging logic, entitlements, payments, and realtime.
**Authority:** `PRODUCT_BRIEF.md` is authoritative for product rules. If this document and the brief differ, stop and ask the owner.

## 1. Principles
- The app user ID equals the Supabase Auth user ID (uuid). Times are UTC `timestamptz`. Money is integer UGX.
- Access is computed from stored Plan records on every request. There is no stored "is paid" flag.
- Every table we create has Row Level Security enabled and no policies, and the `anon` and `authenticated` privileges are revoked, in the same migration that creates the table. The single exception is a narrow SELECT-only policy on Supabase's own `realtime.messages` table (Section 6). Supabase advisors are re-run after every applied migration.
- Only the server-only data-access layer talks to Prisma. Prisma uses a role that bypasses RLS, so every rule in this document is enforced in server code and covered by automated tests.
- Gender for all rules is the gender chosen at signup. It is not editable afterwards; corrections are made by the owner through a reviewed script, not a feature. No orientation data is collected.
- Photo uploads have an invisible technical limit of 20 per user per hour. There is no new-conversation cap.

## 2. Opposite-gender rule (MVP)
Men see and message women, and women see and message men. Discovery, Daily Picks, likes, viewing a profile, creating a conversation and sending a message all require exactly one MALE and one FEMALE participant. The server rejects same-gender attempts on every one of these paths.

## 3. Tables (MVP)
| Table | Key columns | Notes |
|---|---|---|
| `users` | id, gender (FEMALE/MALE), date_of_birth, display_name, deleted_at | 18+ check |
| `profiles` | user_id, intent (MEETUPS/DATING/MARRIAGE/FRIENDS), availability (AVAILABLE/BUSY/HIDDEN, women only), bio (reserved, not used in the MVP: the server never writes it), published_at | one intent, changeable; `published_at` requires at least 2 photos |
| `profile_photos` | id, user_id, storage_path, position | private bucket, signed URLs only |
| `likes` | liker_id, liked_id, created_at | built after messaging and NylonPay; not a messaging gate |
| `conversations` | id, user_a_id, user_b_id (ordered), status, closed_at, last_seq | unique per pair |
| `messages` | id, conversation_id, seq, sender_id, recipient_id, kind (PRESET/CUSTOM), preset_key, sent_at | no body column; unique (conversation_id, seq) |
| `message_contents` | message_id, body | CUSTOM messages only |
| `message_unlocks` | message_id (unique), recipient_id, unlocked_at, reason | reason: NOT_REQUIRED, ACTIVE_PLAN_AT_ARRIVAL, PLAN_ACTIVATION |
| `icebreaker_daily_counts` | user_id, day (Africa/Kampala), count | atomic upsert, maximum 15 |
| `rate_limit_counters` | key, window_start, count | technical counters, no personal data; RLS enabled, no policies |
| `payments` | id, user_id (nullable), plan_code, amount_ugx, provider_reference (unique), status | NylonPay |
| `plan_entitlements` | id, payment_id (unique), user_id, plan_code, starts_at, ends_at | active Plan: starts_at <= now < ends_at |
| `webhook_events` | provider, event_id (unique), received_at, processed_at | idempotency |
| `blocks`, `reports` | blocker/blocked; reporter/reported, conversation, message, reason, status | free safety controls |

`messages.seq` is a per-conversation counter assigned under a row lock on the conversation (`conversations.last_seq`). A global identity column is not used: a later-committing transaction could receive a lower number and a catch-up cursor would skip it.

Photo objects use the private bucket path `{user_id}/{photo_id}.jpg`; the server derives the user ID from the session, validates and re-encodes the image before storage, and stores only the JPEG output. Uploads are limited to 20 per user per hour using `rate_limit_counters`, which has RLS enabled and no client policies; owners receive short-lived signed URLs for their own photos.

## 4. Message rules
- Who may send what: PRESET only from a MALE with no active Plan at the time of sending, at most 15 per day (the day resets at midnight Africa/Kampala). CUSTOM only from a FEMALE, or from a MALE with an active Plan, with no daily total cap; a man with an active Plan can start conversations.
- A MALE without an active Plan can send nothing in a conversation once the other participant has written in it (the locked input bar). Before that, only the 15-preset daily limit applies.
- A HIDDEN woman cannot receive new conversations from anyone. She can start conversations herself. Once she writes, the conversation works normally in both directions and the man can view her profile through it. Existing conversations keep working if she later becomes HIDDEN.
- Presets are constants in code (Appendix A). Messages store only the preset key, never the text, so wording can change later. The server accepts a key only if it applies to "Any" or to the recipient's intent at send time. The text is resolved server-side from the key, only after the unlock check. A locked message exposes no preset key.
- A sender always sees their own messages. A recipient needs an unlock row.
- A locked message returns only `{ locked: true }`: no text, no length, no preview and no preset key.
- Notifications for a locked message carry no sender name and no text. In the signed-in conversation list, a locked conversation shows the sender's name and photo plus a lock bubble, with no text, preview, preset key or message length.
- Message endpoints send `Cache-Control: private, no-store`.

## 5. Unlock flow
- A message to a female recipient gets an unlock row at insert (reason NOT_REQUIRED).
- A message to a male recipient with an active Plan gets an unlock row at insert (reason ACTIVE_PLAN_AT_ARRIVAL). Without an active Plan it gets no row, and no row means locked.
- When a Plan is activated, the webhook transaction records the entitlement and inserts unlock rows (reason PLAN_ACTIVATION, `ON CONFLICT DO NOTHING`) for every locked message waiting for that man, in the same transaction.
- Each unlock row stores its unlock time. When a Plan expires nothing is deleted: existing unlock rows persist, so those messages stay readable, and messages arriving after expiry get no row.

## 6. Real-time chat: signal, then fetch
- Channels: one private Supabase Realtime Broadcast channel per user, topic `user:<user id>`. The client sets `private: true` and uses the user's session token.
- The only policy exception to the "RLS with no policies" rule: a SELECT-only policy on `realtime.messages` for the `authenticated` role, allowed only when the extension is `broadcast` and the topic equals `user:` followed by the caller's own `auth.uid()`. There is no INSERT policy, so clients can never publish. The exact SQL is verified against the current Supabase documentation in the realtime task.
- The owner turns off "Allow public access" in the Supabase Realtime settings so that only private channels are accepted. The Builder never changes Supabase settings.
- Signals are sent server-side from a route handler, after the database transaction commits, using a server-only Supabase key. The key never uses a `NEXT_PUBLIC_` name and never reaches the client bundle; the module that reads it imports `server-only`. The env var name is decided in the realtime task (expected: `SUPABASE_SECRET_KEY`). Docs name env vars only, never values.
- A signal contains only the conversation ID and an event type (`message-arrived` or `entitlement-changed`). It never contains a message body, preset key, sender name or any content-derived data. Locked and unlocked arrivals have the identical shape. No signal is sent to a blocked or deleted user.
- After a signal the client fetches through the normal authenticated endpoint, which applies the lock. Each fetch response includes the Plan's `endsAt`, so the client refetches when the Plan expires.
- Catch-up: realtime does not replay missed events. On reconnect, and as a polling fallback, the client sends its last `seq` per conversation and the `syncToken` the server issued with its previous fetch. The server returns messages above the per-conversation `seq` cursor plus messages unlocked after the token's time minus an overlap of about 2 minutes, which covers commit-order races. The client dedupes by message id. The client never supplies a timestamp. Authorization is re-applied on every fetch, so a forged or stale token can never widen access.
- Before launch, check the Supabase plan's limits for concurrent Realtime connections and message volume.

## 7. Authorization matrix (enforced in server code and tested)
| Action | Allowed when |
|---|---|
| View a profile | signed in; viewer and owner are of opposite gender; profile published; no block either way; owner not deleted. Discovery lists also exclude HIDDEN profiles. A HIDDEN woman's profile is viewable by a man only through an existing conversation. |
| Create a conversation | opposite genders; no block either way; target not deleted and not HIDDEN (a HIDDEN woman can create conversations herself) |
| Like | opposite genders (feature built later) |
| See a photo | the server issues a short-lived signed URL only to a viewer authorized to see that profile |
| Send a message | participant; conversation open; no block; kind rules in Section 4 |
| Read message text | the sender (own messages), or the recipient with an unlock row |
| Receive a realtime signal | own channel only; no signal for blocked or deleted users |
| Create a payment | signed in, for self only |
| Webhook | verified authenticity; idempotent by `event_id` |
| Delete account | owner only, immediate effect |
| Block, report, unmatch | participants only, always free; unmatch closes the conversation and removes the mutual like |

## 8. Required automated tests
- Lock bypass: a direct API call, a list endpoint, server-rendered HTML and a notification payload for a locked message each return no body; another user's message ID gives the same response as a missing one.
- Unlock: activation unlocks the waiting backlog in one transaction; arrival after expiry stays locked; previously unlocked messages stay readable after expiry; a message arriving during activation is unlocked exactly once.
- Sending: concurrent presets never exceed 15; a plan-less man cannot send after the other participant has written; a preset key must match "Any" or the recipient's intent; CUSTOM is rejected for a plan-less man; PRESET is rejected for women and for men with an active Plan.
- Gender and visibility: same-gender attempts are rejected on discovery, profile view, like, conversation creation and message send; a new conversation with a HIDDEN woman is rejected; a conversation that already exists with her keeps working both ways; a HIDDEN woman can start a conversation.
- Realtime: another user's token cannot subscribe to a channel; a client cannot publish; an unauthenticated subscription is refused; a locked-message signal contains no content; blocked or deleted users receive no signals; reconnect catch-up never duplicates or skips messages, including under concurrent sends.
- Secrets: CI fails if a server-only env var name appears in any client component (`"use client"` file), and CI fails if a canary secret value appears anywhere in the client bundle (`.next/static`).
- Payments: a replayed webhook creates no second entitlement.

## 9. Provisional and deferred decisions
- Plan stacking: a second purchase starts when the current Plan ends (revisit in the NylonPay task).
- Account deletion: the account becomes inaccessible instantly, then personal data and photos are purged; payment records are kept but detached from personal data (`user_id` set to null).
- Moderation access to message content is deferred.
- Likes and matches are not a gate for messaging. They are built after messaging and NylonPay, and the `likes` table stays in the schema.
- Authentication sign-in method: email and password with required email confirmation (decided 2026-11-20). Phone sign-in is deferred.
- Launch blockers (not blocking the MVP build): verification for women before they can message men; data-protection obligations and the 18+ approach; Supabase Realtime plan limits.

## Appendix A: Icebreaker catalogue (owner-approved wording, 2026-10-29)
Stored as constants in code with a stable key and the intents each applies to ("Any" means all four). Messages store only the key. The picker shows "Any" presets plus those matching the recipient's intent. Presets are only for men without an active Plan.

| Key | Applies to | Text |
|---|---|---|
| ANY_01 | Any | Hi! Your profile caught my eye. How's your day going? |
| ANY_02 | Any | Oli otya? I'd love to get to know you a little. |
| ANY_03 | Any | Hello! What's the best part of your week so far? |
| ANY_04 | Any | Hi there! If you could be anywhere in Uganda right now, where would it be? |
| ANY_05 | Any | Hey! What's something you're really enjoying lately? |
| ANY_06 | Any | Hi! You seem like someone with good stories. What's one you love telling? |
| ANY_07 | Any | Hello! Tea, coffee or juice: where do you stand? |
| DAT_01 | Dating | Hi! I'd love to take things slowly and see where a conversation goes. |
| DAT_02 | Dating | Hey! What does a perfect weekend look like for you? |
| DAT_03 | Dating | Hello! What's something small that always makes you smile? |
| DAT_04 | Dating | Hi! What are you looking for here? I'm looking for someone genuine. |
| MAR_01 | Marriage | Hello! I'm here looking for something serious and lasting. What about you? |
| MAR_02 | Marriage | Hi! What do you value most in a life partner? |
| MAR_03 | Marriage | Hey! Family matters a lot to me. How about you? |
| MAR_04 | Marriage | Hi! I'd like to get to know you with a serious future in mind. Can we talk? |
| FRI_01 | Make New Friends | Hi! I'm here to meet good people. What do you like doing for fun? |
| FRI_02 | Make New Friends | Hello! What kind of music are you into these days? |
| FRI_03 | Make New Friends | Hey! Any good place in Kampala you'd recommend? |
| FRI_04 | Make New Friends | Hi! What's the last thing that made you laugh properly? |
| MEE_01 | Meetups | Hi! I'd like to meet up soon if we get along. Are you free this week? |
| MEE_02 | Meetups | Hello! I'm not one for long chatting. Coffee sometime if we click? |
| MEE_03 | Meetups | Hey! Would you be up for meeting in person soon? |
| MEE_04 | Meetups | Hi! I'd rather meet than text for days. What area are you in? |

## 10. Implementation notes (BLD-009)

- `prisma/schema.prisma` now holds the identity and messaging tables: `users`, `profiles`, `profile_photos`, `conversations`, `messages`, `message_contents`, `message_unlocks` and `icebreaker_daily_counts`. The migration SQL is committed but has not been applied to any database. Payments, entitlements, webhook events, likes, blocks and reports follow in a later migration.
- Ids default to `gen_random_uuid()` except `users.id`, which is the Supabase Auth user id.
- Row Level Security is enabled and `anon` and `authenticated` privileges are revoked in the same migration. An automated test (`tests/migrations-rls.test.mjs`) fails if any migration creates a table without both.
- Database CHECK constraints: users are 18 or older; photo positions are not negative; the two conversation participants are stored ordered (`user_a_id < user_b_id`); `messages.seq` is positive; sender and recipient differ; a PRESET message has a `preset_key` and a CUSTOM message has none; message bodies are not empty; the daily icebreaker count is between 0 and 15.
- Deleting a user deletes their profile, photos, conversations, messages, unlock records and counters (cascade). Revisit this when retention rules are decided.
- Not decided yet: a maximum message length, a maximum bio length, and a format check for preset keys. Rules that span more than one table (for example that a message's sender and recipient are the two participants of its conversation, or that they are of opposite gender) are enforced in server code and tested.
- Prisma's generated `CREATE SCHEMA IF NOT EXISTS "public"` statement was removed from the migration on purpose: the schema exists on Supabase, and the statement may need database-level CREATE privilege that the dedicated `prisma` role does not have.
- There is no foreign key from `users.id` to Supabase's `auth.users`; the link is by value only. Whether to add one, and the extra database privilege it would need, is decided in the Supabase Auth task.

## 11. Implementation notes (BLD-010)

- A second migration adds `likes`, `blocks`, `reports`, `payments`, `plan_entitlements` and `webhook_events`, with Row Level Security, revoked `anon` and `authenticated` privileges and CHECK constraints in the same migration. It is committed but has not been applied to any database.
- `likes` and `blocks` have composite primary keys and a CHECK that a user cannot like or block themselves. Deleting a user removes their likes and blocks.
- `reports` keep their row when the reporter, the reported user, the conversation or the message is deleted: those links are set to null, so a report cannot be erased by deleting an account. The reason is free text until the list of reasons is decided. Revisit with the retention rules.
- `payments` use two reference fields: `reference` (our own unique UUID, generated by the database and sent to the payment provider as our transaction reference) and `provider_transaction_id` (the provider's id, stored when the payment is confirmed). They replace the single `provider_reference` column in the table sketch in Section 3. The payment provider is NylonPay (it replaced LivePay on 2026-11-09). A payment keeps its row when its user is deleted (`user_id` is set to null), as approved. The database checks only that the amount is positive; the server checks the amount and currency for each Plan, so a price change does not need a migration.
- `plan_entitlements` has one row per payment (unique `payment_id`) and a CHECK that `ends_at` is after `starts_at`. The active Plan is the row where `starts_at <= now < ends_at`. A payment that has an entitlement cannot be deleted. Preventing overlapping entitlements for one user is done in server code, using "a second purchase starts when the current Plan ends".
- `webhook_events` is unique on `(provider, event_id)`, which makes webhook processing idempotent.

## 12. Onboarding and the account gate

- `users.id` equals the Supabase Auth user id. The users row is created only by the onboarding Server Action after sign-in.
- Onboarding collects gender, date of birth, display name and intent. Women start with availability `AVAILABLE` (provisional); men start with no availability. Bio is reserved and not used in the MVP.
- The account gate is enforced server-side: a signed-in user without a users row can reach only `/onboarding`; a user with a users row cannot access `/onboarding` or resubmit gender.
- `users.gender` is immutable: the database trigger in migration `20261122120000_users_gender_immutable` raises an error on any change. The migration was applied to the Eluda dev database on 2026-11-22 by the owner (BLD-015c) and verified by the Brain. The owner's reviewed correction script disables the trigger temporarily.
- Location is not collected in onboarding. A district, chosen from a list and stored as a code with the source of the list recorded, becomes required when Discovery is built.
- Age is self-declared and computed on the server from the Africa/Kampala date. Under-18 submissions do not store a date of birth or create users or profiles rows; the Supabase Auth user is deleted best effort and the session is ended.
- Known edge: `users_adult_check` uses the UTC date while the app uses the Africa/Kampala date, so for up to 3 hours around an 18th birthday the database may reject a user the app accepts; the app returns a generic error.

## Profile and photos (decided 2026-11-22)

A profile contains display name, age computed on the server (never date of birth), intent and photos; a district is added when Discovery is built. Owners may edit display name and intent, but not gender or date of birth. Women's availability is Available, Busy or Hidden (default Available); Hidden excludes a woman from Discovery and new conversations when those features are built. Profiles use a private `profile-photos` bucket without storage policies. Photo upload, owner display, deletion and main-photo selection are implemented (BLD-019). Publishing is implemented with explicit Publish and Unpublish actions; the server enforces the 2-photo minimum inside a transaction that locks the profile row. The pure photo-visibility function exists (BLD-020) but is not wired to a page; it permits owners to view their own photos unless deleted, and other viewers only when signed in, opposite-gender, not blocked either way, and the owner is published and not deleted. Short-lived signed URLs are used for allowed viewers.

### Read-only storage checks
The owner and the Brain can run these read-only queries to find stored objects without a row and rows without a stored object. Both should return no rows.

```sql
select o.name from storage.objects o where o.bucket_id = 'profile-photos' and not exists (select 1 from public.profile_photos p where p.storage_path = o.name);
```

```sql
select p.id from public.profile_photos p where not exists (select 1 from storage.objects o where o.bucket_id = 'profile-photos' and o.name = p.storage_path);
```

## Integration test harness (BLD-023)

The integration tests use the throwaway local Postgres database named by `TEST_DATABASE_URL`. Before resetting it, the harness permits only `localhost`, `127.0.0.1` or `::1` and a database named `eluda_test` or `eluda_test_<lowercase letters or digits>`; it also verifies the connected database name before dropping the `public` schema. `REQUIRE_TEST_DB=1` makes a missing `TEST_DATABASE_URL` fail the run instead of silently skipping integration tests. CI uses a `postgres:16` container and requires the test database. Locally, integration tests are skipped when `TEST_DATABASE_URL` is unset.

## Plans and entitlement (BLD-024)

The server-side catalogue defines Spark Plan (UGX 5,000 for 24 hours), Connect Plan (UGX 15,000 for 7 days) and Plus Plan (UGX 30,000 for 30 days); Eluda Free (UGX 0) is outside the Plan codes and has no entitlement row. A Plan is active when `starts_at <= now < ends_at`, and access is read from stored entitlements on every call without caching. New entitlements stack at the latest existing end time, or start at payment confirmation when no Plan remains active. Each payment has at most one entitlement. `grantPlanEntitlement` locks the user row while validating the confirmed payment and creating its entitlement.

## Conversation rules (BLD-025a)

Conversation participants must be one MALE and one FEMALE, both not deleted, with no block in either direction; rows store the lowercase UUIDs in ascending order, with one row per pair. A new conversation requires both profiles to be published. A HIDDEN woman cannot be the target of a new conversation, but can start one herself; an existing OPEN conversation remains available if a profile is later unpublished or hidden. CLOSED conversations stay closed and are never reopened. There is no new-conversation cap. Target failures share the public message “This person is not available.” The checks and insert are not one transaction, so a block created between the check and insert may not be caught; the send path rechecks blocks in BLD-025b. The published-profile requirement for new conversations was approved by the owner on 2026-12-10.

## Sending messages (BLD-025b)

Each send runs in one database transaction. It locks the OPEN conversation row and increments `last_seq` in one `UPDATE`, which allocates a gap-free sequence; then it checks participation, account deletion, opposite gender and blocks. For a male recipient, the sender takes a `FOR SHARE` lock on that user's row before reading the Plan, so sends serialize with Plan activation (which locks the user `FOR UPDATE`). A female may send CUSTOM only. A male with an active Plan may send CUSTOM only. A male without an active Plan may send PRESET only until the other participant has sent a message; after that he cannot send either kind until his Plan is active. CUSTOM bodies are trimmed and limited to 1–1,000 Unicode code points; the owner may change this limit. Other content is stored verbatim, including phone numbers.

PRESET messages store only their catalogue key, never a content row. Keys must exist and apply to the recipient's intent. Plan-less men may send at most 15 presets per Africa/Kampala calendar day. An atomic daily-count upsert enforces the cap; every failed send rolls back its count and sequence increment. A female recipient gets an unlock row with `NOT_REQUIRED`; a male recipient with an active Plan gets `ACTIVE_PLAN_AT_ARRIVAL`; a male recipient without an active Plan gets no unlock row. The fixed send error codes are `UNAVAILABLE`, `INVALID_INPUT`, `INVALID_PRESET`, `INVALID_BODY`, `KIND_NOT_ALLOWED`, `LOCKED_NO_PLAN` and `DAILY_LIMIT`.

The locked read model is deferred to BLD-025c, and the composer state and route wiring are handled by the route task.

## Reading messages (BLD-025c)

The thread read model returns the conversation ID, other participant ID, ascending message page, `hasMore`, conversation `lastSeq`, and `planEndsAt` for a male viewer so the client can refetch when the Plan expires. A readable message includes its kind and text. A locked message has exactly five keys: `id`, `seq`, `sentAt`, `mine: false`, and `locked: true`; `sentAt` remains visible on locked bubbles by owner decision. The SQL `CASE` expressions return NULL for `kind`, `preset_key` and `body` unless the viewer sent the message or has an unlock row, so locked content never leaves the database.

The result is null for a nonparticipant, unknown or malformed conversation ID, closed conversation, block in either direction, or either deleted/missing participant. The default page limit is 50; invalid limits fall back to 50 and larger limits clamp at 100. Without `afterSeq`, the latest page is returned ascending; with `afterSeq`, later sequence values are returned ascending. `unlockedSince` is a server-only catch-up input; clients never supply timestamps. It includes rows whose unlock was written after that point, even if their sequence is at or below the cursor. The conversation list read model is deferred to BLD-025d.
