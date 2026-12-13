# PostHog analytics

Plane: https://app.plane.so/armaldio/browse/56365-166

## Consent

Optional analytics is disabled until opt-in. Replay requires its own permission and is restricted to anonymous browsing on selected public pages. Cookie settings in the footer and privacy page allow withdrawal. Choices expire after 180 days. No account identification is performed. Search strings, form content and private route URLs must not be sent as event properties.

## Insights to configure in PostHog

Use the website application property and exclude detected automated traffic in the Web Analytics bot filters (verify available classification fields in the project). Compare against an unfiltered view. Do not equate undetected bots with verified humans.

- Audience: pageviews and unique anonymous browser IDs, broken down by public pathname, device, and referral domain.
- Engagement: unique browser IDs performing search_performed or search_result_selected, movie_viewed or voice_actor_viewed; trend counts separately.
- Search funnel: search_performed to search_result_selected to a detail view; report result counts and selected media type.
- Contribution funnel: signup_submitted and content_report_submitted; signup_submitted is not confirmed account creation.
- Retention: returning consented browser IDs, not people or account retention.
- Replay: review only eligible, separately consented public sessions.
- Bots: compare detected automated versus regular captured traffic. Cloudflare remains the source for total edge requests, including scrapers without JS. Do not divide raw HTTP requests by client pageviews to infer a human share.

The client data excludes refused, blocked and unavailable analytics; consent-selection bias, browser resets, blockers and sophisticated bots affect every estimate. These are configuration recipes, not dashboards created in the live project.

## Release gate

Verify SDK configuration against the installed version, consent and withdrawal requests/storage with a browser network trace, masking and route transitions in actual replay payloads, and privacy disclosure (including PostHog region, retention and subprocessors) before merging. Run changed-file formatting, website typecheck, focused tests and CI. Do not test against the production analytics endpoint.
