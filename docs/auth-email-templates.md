# DubbingBase Auth email templates

The six authentication emails and seven optional security notices share one
DubbingBase design. Supabase Auth owns these templates; Resend remains the
SMTP transport. This does not add emails to the manual voice-actor claim
process.

## Source and previews

Subjects and file paths are set in
[`packages/database/supabase/config.toml`](../packages/database/supabase/config.toml)
using the Supabase `auth.email.template` and `auth.email.notification` options.
The HTML bodies in [`supabase/templates/`](../packages/database/supabase/templates)
are checked in so both Supabase CLI and the deploy job can read them.

The message-specific title, copy, and action are in `scripts/build-auth-emails.mjs`.
The shared logo, Inter font stack, palette, email-safe layout, buttons, and
footer are in `scripts/lib/auth-email-layout.mjs`. New messages use that same
layout automatically when added to the generator. A new Supabase template type
also needs a matching entry in `config.toml` and the deploy script’s allowlist.

After changing a message or the shared layout, regenerate the HTML and update
the subject in `config.toml` if needed:

```sh
out="$(mktemp -d)"
node scripts/build-auth-emails.mjs "$out"
cp "$out"/*.html packages/database/supabase/templates/
rm -r "$out"
python3 scripts/sync-auth-emails.py --validate
```

[Previews of all 13 templates](auth-email-gallery.md) (synthetic data, rendered
in a browser, not in an inbox). The templates use neutral English like the
current callback. The icon is the same PNG used by the site header. The
Inter Latin WOFF2 is the site font from the Google Fonts distribution
(`fonts.gstatic.com/s/inter/v21`), self-hosted under `/fonts` with its SIL OFL
license. Both are shared static assets, without recipient identifiers. Clients
that block images or webfonts still show the DubbingBase name, readable system
fonts, and the same actions. There are no tracking pixels or scripts.

## Deployment

- The Auth email workflow validates the checked-in HTML on all branch pushes.
  On every push to `main`, including a merge, it compares the configuration
  with the production Supabase project and only writes changed subjects and
  HTML. It uses the repository’s existing `SUPABASE_ACCESS_TOKEN`.
- The [Management API](https://supabase.com/docs/reference/api/v1-update-auth-service-config)
  is intentionally used instead of `supabase config push`: the local config
  also contains a localhost Site URL and local-only Auth settings. The
  workflow does not modify SMTP, sender, Site URL, redirect allow list,
  signup, OTP settings, or whether the security notices are enabled.
- It checks the current authentication links and whether a passcode is
  printed before making any change. Signup and magic link preserve the
  [website callback](auth-email-links.md); invite, recovery and email change
  preserve Supabase’s link; reauthentication displays Supabase’s code. If a
  dashboard edit changed any of those actions, the deployment fails without
  writing until the versioned template has been adapted. After writing,
  the workflow reads back all template values to verify the result.

Before the first merge, save the current subjects and bodies in a private
place in case you need to restore them. After the first successful workflow
run, use fresh messages on test accounts to verify actual inbox rendering
and confirm the expected redirect and session behavior. Browser previews
are not a substitute for this check.

To revert to a previously versioned set, revert the template change in Git.
To restore pre-Git templates, first disable the deploy workflow, restore the
private backup in the dashboard, then update the versioned files before
re-enabling the workflow. No credentials or real one-time links belong in Git.
