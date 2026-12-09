# ELUDA Decision Log

**Purpose:** Single record of important product, design, architecture and release decisions.

Statuses: **Approved**, **Proposed**, **Open**, **Superseded**. Only the product owner can approve key product and production decisions. This log records decisions; it does not claim that features are implemented.

## DEC-001 — Initial audience and market
- **Status:** Approved
- **Decision:** ELUDA initially targets adults aged 18 and above in Uganda.
- **Notes:** User research and segmentation remain to be validated.

## DEC-002 — Adult-only service
- **Status:** Approved
- **Decision:** The service is intended for adults aged 18 and above.

## DEC-003 — Privacy and consent
- **Status:** Approved
- **Decision:** Privacy, informed consent, contact-sharing control, reporting and blocking are foundational requirements.
- **Security requirement:** Sensitive or locked content must not be exposed in HTML, client state, API responses or other client-accessible payloads before server-side authorization succeeds.
- **Caveat:** Profile verification must not be presented as a guarantee of safety or trustworthiness.

## DEC-004 — UI/UX before feature implementation
- **Status:** Approved
- **Decision:** Complete and review the UI/UX system design before building the main frontend feature set.

## DEC-005 — Visual direction
- **Status:** Proposed
- **Proposal:** Deep plum, warm ivory, rose pink and restrained gold accents.
- **Open:** Final identity, tokens, typography, iconography and component rules.

## DEC-006 — Technical stack
- **Status:** Superseded 2026-10-26
- **Historical proposal:** Next.js/TypeScript/Tailwind frontend; Django and PostgreSQL backend; Django Channels/Redis if justified.
- **Disposition:** Superseded by the final stack decision recorded below. The proposal is retained as history, not as current direction.

## DEC-007 — Chat access pass model
- **Status:** Superseded 2026-10-26; historical wording retained for decision history
- **Disposition:** See “Final stack and product rules (2026-10-26)” below for current Plan terminology and rules.
- **Decision:** The current pass options are Spark (UGX 5,000 / 24 hours), Connect (UGX 15,000 / 7 days), and Plus (UGX 30,000 / 30 days). Eluda Free is UGX 0 ongoing.
- **Decision:** An active Spark, Connect or Plus pass unlocks reading incoming messages from women and allows free replies while access is active.
- **Constraint:** Do not confuse chat access passes with VIP/VVIP profile tiers. VIP/VVIP profile tiers and paywalled profile photos are not part of the current product direction.
- **Open:** Payment provider, checkout experience, refunds, activation/expiry handling and applicable legal/compliance review remain to be decided.

## DEC-008 — Gender-specific messaging
- **Status:** Superseded 2026-10-26; historical wording retained for decision history
- **Disposition:** See “Final stack and product rules (2026-10-26)” below for current blind-lock behavior and fixed input-bar notice.
- **Women:** Can send unrestricted custom messages for free. Preset icebreakers are not required.
- **Men:** Can initiate with up to 15 free preset icebreakers per day. Sending an icebreaker does not unlock the woman's reply; reading her reply requires an active Spark, Connect or Plus pass.
- **Male Blind Lock:** Without an active pass, message content must remain inaccessible. Show this exact notice: `[Name] sent you a message. Upgrade to VIP to read it.`
- **After unlocking:** The man can read the message and reply freely. If the message includes a WhatsApp number, that content becomes visible after unlocking.
- **Security:** Enforce the lock on the server; hiding content visually is insufficient.

## DEC-009 — Casual / Hookups category rates
- **Status:** Superseded 2026-10-26; historical wording retained for decision history
- **Disposition:** The current Meetups category has no price, rate or money fields; see the final dated decision below.
- **Decision:** For women publishing in the Casual / Hookups category, provide Short Time and Overnight rate fields.
- **Validation:** At least one of the two rate fields must be completed to publish in this category.

## DEC-010 — Profile and discovery rules
- **Status:** Approved as the current product decision; implementation status not established
- Gender selection at signup is Female or Male and occurs before choosing a connection category.
- Users must be signed in to use Discovery.
- Profiles require at least two photos.
- Women can set availability to Available, Busy or Hidden. Hidden profiles are excluded from Discovery.
- Daily Picks is envisioned as approximately 3–5 recommended profiles in Discover; detailed UI and selection logic remain open.

## DEC-011 — Safety controls and profile tiers
- **Status:** Approved
- **Decision:** Reporting, blocking and unmatching are free safety controls.
- **Decision:** Do not add VIP/VVIP profile tiers, paywalled or blurred profile photos, paid priority placement, rewind, or paid profile-viewing/discovery perks unless the product owner explicitly reopens those decisions.

## DEC-012 — Monetisation implementation gate
- **Status:** Approved
- **Decision:** Do not implement payment integration or paid-Plan functionality until the relevant payment and product implementation plan has been reviewed and explicitly approved. The Plan model recorded in DEC-007 is a product decision, not proof of a payment integration or live purchase flow.

## DEC-013 — Production change control
- **Status:** Approved
- **Decision:** Do not merge to production, deploy production or make destructive production changes without explicit owner approval.

## Open decisions and validation
- Final brand identity and design tokens.
- Discovery behavior and matching rules (the relationship-intent options are decided; see the 2026-10-29 section below).
- Daily Picks interface and selection logic.
- Verification approach and review states.
- Authentication sign-in method, storage configuration and final real-time details (the signal-then-fetch design is approved; see the 2026-10-29 section below).
- PWA scope and timing.
- Payment provider, checkout, Plan activation/expiry, refunds and compliance.
- Moderation operations, data retention, account deletion workflow, accessibility and language support.
- Applicable Ugandan privacy and data-protection obligations before launch.


## Final stack and product rules (2026-10-26)
- **Status:** Approved product and architecture direction; implementation status unverified
- No contact-sharing button or flow exists; a WhatsApp number typed in a message is part of that message and follows the message lock.
- **Audience:** ELUDA serves adults aged 18 and above across Uganda; users choose their relationship intentions.
- **Stack:** Next.js App Router for frontend and backend, TypeScript, Tailwind CSS, Prisma ORM, Supabase PostgreSQL and Vercel hosting. There is no separate backend service; the Next.js application lives at the repository root.
- **Plans:** Spark Plan UGX 5,000 / 24 hours; Connect Plan UGX 15,000 / 7 days; Plus Plan UGX 30,000 / 30 days; Eluda Free at UGX 0. Payments use LivePay and activation is webhook-driven.
- **Female messaging:** Female users can initiate contact and send custom messages freely, without a Plan or payment.
- **Male messaging:** Male users without an active Plan can send 15 preset icebreakers per day and cannot read or reply to a woman's message.
- **Blind lock:** Locked messages show only a chat bubble with a lock icon. The disabled input displays the fixed upgrade text and a See Plans button that opens the payment modal. Locked content must not reach client-accessible payloads before server-side Plan authorization.
- **Expiry:** Previously unlocked messages remain readable after a Plan expires; new incoming messages are locked.
- **Meetups:** Meetups is an intent category without price, rate or money fields.
- **Availability and discovery:** Women can set Available, Busy or Hidden; Hidden profiles are excluded from Discovery. Profiles require at least two photos. Discovery is for signed-in users only. Daily Picks are part of ordinary Discover recommendations.
- **Removed direction:** VIP/VVIP profile tiers, restricted or blurred photos, priority placement and rewind are removed. Reporting, blocking and unmatching remain free.
- **Required capabilities:** Instant account deletion and webhook-driven payment activation are requirements, not claims of implementation.
- **Open items:** Final visual identity and design tokens; discovery and recommendation rules and Daily Picks presentation and logic; MVP launch criteria and success metrics; verification provider and review process (launch blocker: women must be verified before they can message men); authentication sign-in method; refunds; private photo bucket configuration and access policy; PWA caching, installability and browser notification support; retention and deletion details, moderation operations (including moderator access to message content, deferred), languages and accessibility targets; Supabase Realtime plan limits before launch.

## Data model, realtime and messaging decisions (2026-10-29)
- **Status:** Approved product and architecture direction; items marked provisional may be revisited; implementation status unverified. Full design: `docs/DATA_MODEL_AND_AUTHORIZATION.md`.
- **Relationship intents:** exactly four (Meetups, Dating, Marriage, Make New Friends), stored as MEETUPS, DATING, MARRIAGE, FRIENDS. A profile holds one and can change it at any time. Meetups has no price, rate or money fields and no extra features.
- **Opposite-gender only (MVP):** men see and message women, and women see and message men. No same-gender discovery or messaging and no orientation data. Gender is the gender chosen at signup and is not user-editable afterwards; corrections are made by the owner through a reviewed script.
- **Likes and matches:** not a gate for messaging; built after messaging and LivePay; the `likes` table stays in the schema. Unmatch closes the conversation and removes the mutual like.
- **Hidden:** a Hidden woman cannot receive new conversations from anyone; existing conversations keep working; she can start conversations herself.
- **Presets:** only men without an active Plan send presets (15 per day, resetting at midnight Africa/Kampala) and they cannot send once the other person has written. Men with an active Plan send custom messages with no daily total cap, including to start conversations. Presets are constants in code; messages store only the preset key.
- **Unlock:** activating a Plan unlocks every message waiting for that man; messages arriving during an active Plan unlock on arrival; each message stores an unlock time; unlocked messages stay readable after expiry; messages arriving after expiry stay locked.
- **Notifications and list:** locked-message notifications carry no sender name and no text. In the signed-in conversation list a locked conversation shows the sender's name and photo plus a lock bubble, with no text, preview, preset key or message length.
- **Real-time chat (MVP):** signal, then fetch, over private per-user Supabase Realtime channels. Signals carry only a conversation ID and an event type. The single RLS policy exception is a SELECT-only policy on `realtime.messages` for the user's own channel; clients cannot publish. The server-only Supabase key never uses a `NEXT_PUBLIC_` name; CI checks enforce this.
- **Build order:** message lock with fetch-based bypass tests first, then real-time signals, then LivePay (which adds the entitlement-changed signal).
- **Provisional:** a second Plan purchase starts when the current Plan ends; account deletion makes the account inaccessible instantly, then purges personal data and photos, with payment records kept but detached from personal data; moderator access to message content is deferred.
- **Launch blockers (not blocking the MVP build):** verification for women before they can message men (method and provider open); data-protection obligations and the 18+ approach; Supabase Realtime plan limits.

## Payment provider: NylonPay (2026-11-09)
- **Decision:** NylonPay replaces LivePay as the payment provider. This supersedes the LivePay references in the "Final stack and product rules (2026-10-26)" section.
- **Plan activation:** Stays webhook-driven, idempotent and computed server-side.
- **Implementation:** NylonPay integration details (webhook handling, phone-number prompt, sandbox keys) are defined in the payments task.

## Authentication (2026-11-20)
Authentication: email and password with required email confirmation (2026-11-20). Phone sign-in is deferred and undecided. Anonymous sign-ins, social logins and manual linking are off.

## Onboarding and account gate (2026-11-22)
- After sign-in, a user without an Eluda users row must complete onboarding before accessing anything else. The row is created server-side with a nested profiles row.
- Onboarding collects gender (Female or Male, immutable after creation), date of birth, display name (2 to 30 Unicode code points; letters, spaces, hyphens and apostrophes) and one intent (Meetups, Dating, Marriage or Make New Friends). There is no bio in the MVP; the existing column is reserved and never written. Location is not collected during onboarding.
- Age is computed server-side from the Africa/Kampala calendar date and is self-declared. An under-18 submission stores no date of birth, creates no users or profiles row, deletes the Supabase Auth user best effort and ends the session. Real age verification remains an open launch blocker.
- Women start with availability `AVAILABLE` (provisional); men start with no availability. A district chosen from a list and stored as a code, with the list source recorded, becomes required when Discovery is built.
- `SUPABASE_SECRET_KEY` is a server-only dedicated named secret used only in `lib/supabase/admin.ts` to delete the Auth user for an under-18 sign-up. It is never exposed to client code.
- The `users.gender` immutability trigger is recorded in migration `20261122120000_users_gender_immutable`; it was applied to the Eluda dev database on 2026-11-22 by the owner (BLD-015c) and verified by the Brain. The owner's reviewed correction script temporarily disables the trigger.

## Profile photos and profile basics (2026-11-22)
- **Profile basics — decided:** The profile shows display name, age computed on the server (never date of birth), intent and photos; district is added when Discovery is built. Display name (same character rules) and intent can be edited; gender and date of birth cannot. Onboarding shows the computed age (“You are N. Is that right?”) before account creation; later corrections go through the owner using a reviewed script.
- **Women's availability — decided:** Women have Available, Busy or Hidden on the profile screen; it defaults to Available. Hidden removes a woman from Discovery and prevents new conversations when those features are built.
- **Photo counts and formats — decided; not yet implemented (BLD-019):** A profile has 2 to 6 photos. JPEG, PNG and WebP are accepted; the server validates real file contents and size. The first photo is the main photo. The MVP has no drag and drop; it uses “Make main” and “Delete” buttons. A published profile cannot delete a photo if fewer than 2 would remain.
- **Upload processing — decided; not yet implemented (BLD-019):** The browser downscales photos before upload to account for Vercel's request body limit (about 4.5 MB) and mobile data costs. A route handler receives each upload; the server uses Sharp to re-encode it as JPEG with a long side of about 1600 pixels and strips all metadata, including GPS. Only the re-encoded JPEG is stored; the original is never retained. Add a technical upload rate limit.
- **Photo privacy and deletion — decided; not yet implemented (BLD-019):** Store photos in the private `profile-photos` bucket with no storage policies. Serve them only through short-lived signed URLs issued to allowed viewers: signed in, opposite gender, not blocked either way, and the profile published; owners can see their own unpublished profile. Deleting a photo or account removes the stored file and leaves no orphan objects; verify this in BLD-019 tests.
- **Publishing — decided; not yet implemented (BLD-019):** Publishing requires an explicit “Publish profile” action and at least 2 photos; it is not automatic.
- **Open question:** Whether a Hidden woman's photos stay visible to existing conversation partners remains undecided.

## Profile photo pipeline (2026-11-23)
- Browser downscaling followed by a route-handler upload keeps requests below Vercel's approximately 4.5 MB function body limit and reduces mobile data use; direct-to-storage uploads were rejected because unsanitized originals, including GPS metadata, would first reside in storage and require quarantine and cleanup.
- The server validates image magic bytes and decodes with sharp, then re-encodes to JPEG with a 1600 px maximum long side and removes image metadata. The original upload is never stored.
- Photos use the owner's private `profile-photos` bucket with no storage policies. Owners see photos through signed URLs that expire after 300 seconds.
- `SUPABASE_SECRET_KEY` remains in `lib/supabase/admin.ts`; that module is imported by `lib/onboarding/actions.ts` and by the single storage service importer, `lib/photos/service.ts`, for Auth deletion and photo storage operations.
- The `rate_limit_counters` table tracks technical upload counts, with a limit of 20 uploads per user per hour; rate limiting fails closed if the database is unavailable. The migration is committed but not applied.
- Publishing and visibility to other viewers are deferred to BLD-020.

## Publishing and photo visibility (2026-11-23)
- Profiles have explicit Publish and Unpublish buttons. Publishing requires at least 2 photos and is enforced in server code under the profile-row lock.
- Owners can view their own photos unless their account is deleted. Other viewers can see photos only when signed in, of the opposite gender, not blocked either way, and the owner is published and not deleted.
- Every denial from the viewer photo service returns the same empty result to callers.
- The account-deletion photo helper exists; no feature calls it yet.
- Open question: whether a Hidden woman's photos stay visible to existing conversation partners remains open.

## Visual palette and profile screen (2026-11-24)
- **Approved palette:** ink #28142B, plum #4A2148, ivory #FBF6F0, muted #6B5A69, line #D9C9D6, error #B42318, success #146C43, rose #C4476F and gold #B8893A.
- **Usage:** muted text is #6B5A69 or darker; gold is decorative only, never text or behind white text; rose is reserved for large text or buttons with white text and never small text on ivory; success and error text use their approved tokens. Fraunces 600 is the profile display font.
- Use one primary button per screen state.
- A photo's ⋯ options menu replaces inline Make main and Delete controls. Profile changes use one Save changes button.
- The logo mark and removal of the auth-page wordmark are part of the logo task.

## Final decisions round (2026-11-24)
- Logo and palette: logo variant A is approved (the E only, with the rose dot, in the plum square); the palette is approved; gold is decorative only; rose is used only for large text or buttons with white text.
- Monetisation boundaries: likes, matches and any “who liked you” list stay free in the MVP; there is no paywall on profiles, photos, likes or matches; profile cards have no view counters, like counters or “online now” indicators; profiles have no phone number, WhatsApp icon or contact button (a number appears only inside an unlocked message). A paid “see who liked you” list may be revisited after launch only if conversion to a Plan is weak; the owner sets the threshold later.
- Homepage redesign is deferred until before launch. Direction: a minimal single-screen hero with one headline, one “Create account” button, a small “Sign in” link and a footer (Terms, Privacy, Safety, Help). The hero idea is “What are you looking for?” with four large tappable choices (Meetups, Dating, Marriage, Make New Friends), each linking to sign-up with that intent preselected. Do not use photos of people until real members have agreed in writing to appear. Copy must say what Eluda is and that it is for Uganda. Do not copy another app’s layout, wording or imagery.
- The Plans page is a later task near launch. Use one honest line under the main button (“Free to join. Men need a Plan to read and reply to messages. See plans.”) and a separate `/plans` page linked from the footer with the three Plans, what is free and a plain-language explanation of the lock. Write the copy once and reuse it in the See Plans modal. Label it “Plans are coming soon” if published before NylonPay works. Make no refund or auto-renewal claims until decided and built; the Brain reports what NylonPay supports first.
- BLD-022 (icons from logo A and homepage fixes) follows BLD-021.
- The queue after BLD-022 is the core path: entitlement model, message lock with bypass tests, realtime signals and NylonPay payments. Do no other design work before the core is built.

## Sign-up verification by email code (2026-11-22)
- Sign-up confirmation moves from a link to a numeric code entered in the app; password reset remains link-based.
- Resend is included with a 60-second countdown. An unconfirmed user who signs in with the right password gets a fresh code and the code-entry screen.
- Recommended dashboard settings are code length 8 and a short expiry; the app accepts 6–10 digits.
- Supabase per-IP rate limits may see Vercel server addresses rather than user addresses; revisit before launch. Codes can only be guessed within Supabase's own attempt limits.

## Auth dashboard settings (2026-11-22)
- Owner-reported settings: Confirm email on; allow new users to sign up on; anonymous sign-ins off; manual linking off; magic links and email OTP off; email OTP length 8; email OTP expiration 900 seconds; minimum password length 10.
- Leaked-password protection is not available on the free plan (Pro and above).
- 'Secure password change' and 'Require current password when updating' were left unchanged; changing them requires retesting password reset.
