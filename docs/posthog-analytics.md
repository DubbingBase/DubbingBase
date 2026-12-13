# PostHog analytics

Plane: https://app.plane.so/armaldio/browse/56365-166

## Consent

Optional analytics is disabled until opt-in. Replay requires its own permission and is restricted to anonymous browsing on selected public pages. Cookie settings in the footer and privacy page allow withdrawal. Choices expire after 180 days. After analytics consent, signed-in accounts use an internal account UUID prefixed with account: as the distinct ID. No email, name or arbitrary person properties are sent. A fresh SDK identity is created before linking a newly signed-in account; logout and account switching reset the SDK. Anonymous replay history must never be merged into an account. Consent records include a version, decision timestamp and expiry; opt-in emits analytics_consent_granted only after permission. Search strings, form content and private route URLs must not be sent as event properties.

## Insights to configure in PostHog

Use application = website and the host filter for dubbingbase.com. In PostHog insights, exclude detected automated traffic with event property $virt_is_bot = false. Break down by $virt_traffic_type (Regular, AI Agent, Bot, Automation) and inspect $virt_bot_name / $virt_bot_operator for automation. See https://posthog.com/docs/web-analytics/bot-detection. Compare against an unfiltered view. Do not equate undetected bots with verified humans.

- Audience: pageviews and unique consenting distinct IDs (anonymous browsers and identified accounts), broken down by public pathname, device, and referral domain.
- Engagement: unique browser IDs performing search_performed or search_result_selected, movie_viewed or voice_actor_viewed; trend counts separately.
- Search funnel: search_performed to search_result_selected to a detail view; report result counts and selected media type.
- Contribution funnel: signup_submitted and content_report_submitted; signup_submitted is not confirmed account creation.
- Retention: returning consented distinct IDs; segment identified accounts separately. Do not equate browser IDs or consented traffic with people.
- Replay: review only eligible, separately consented public sessions.
- Bots: compare detected automated versus regular captured traffic. Cloudflare remains the source for total edge requests, including scrapers without JS. Do not divide raw HTTP requests by client pageviews to infer a human share.

The client data excludes refused, blocked and unavailable analytics; consent-selection bias, browser resets, blockers and sophisticated bots affect every estimate. These are configuration recipes, not dashboards created in the live project.

## Project configuration and retention

Owner-approved settings (2026-12-13): EU project 98330; consent 180 days; events 12 months; replay 7 days; replay sampling 10%; IP anonymization; account identification; Web Vitals, Heatmaps, Error tracking and Autocapture. The live project settings update confirmed IP anonymization and 10% sampling, the five selected product settings enabled, and console/network capture disabled. The events retention default is already 12 months on the current plan; no destructive retention update was required. Default retention cleanup may not yet have removed older events. Heatmaps have separate 90-day retention. Identified person profiles persist until explicitly deleted.

**Release blocker:** the shortest native replay retention option is 30 days, not the requested 7 days. The project still uses 30 days and the draft privacy notice reports that actual configuration. Do not release until the owner explicitly approves 30 days or a separately reviewed, reliable seven-day purge process is configured and verified, and update the notice to match. Do not silently substitute a longer period. See https://posthog.com/docs/session-replay/recording-retention and https://posthog.com/docs/privacy/data-storage.

Autocapture is limited to clicks on safe public routes without query strings or fragments, with masked text/attributes and no form fields. Heatmaps retain only approved public URL keys and coordinates. Web Vitals keep numeric metrics without DOM attribution. Error tracking retains exception types and first-party JS stack locations but redacts messages. Replay is separately consented, restricted to signed-out public pages and masked; native sampling is never overridden. These trade-offs reduce diagnostic detail to avoid accidental disclosure.

## Account erasure procedure

Before deleting an authenticated account, record its internal UUID in the authorized deletion workflow (never in public logs). In the EU PostHog project, locate the person by exact distinct ID account:<uuid>. Handle the verified data subject request and delete that person with associated events and recordings where supported; verify the result and record completion in the restricted erasure workflow. Do not delete other persons or rely on event retention to delete person profiles. See https://posthog.com/docs/privacy/data-storage. The current application admin deletion endpoint only deletes the Supabase user. There is no automatic PostHog deletion integration; confirm a reliable owner-operated erasure procedure or implement a separately reviewed server-side integration before release. Do not put a personal API key in the client.

## Release gate

Verify SDK configuration against the installed version, consent and withdrawal requests/storage with a browser network trace, masking and route transitions in actual replay payloads, and privacy disclosure (including PostHog region, retention and subprocessors) before merging. Run changed-file formatting, website typecheck, focused tests and CI. Do not test against the production analytics endpoint.
