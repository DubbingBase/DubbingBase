# DubbingBase Auth email templates

The six authentication emails and seven optional security notices share one
DubbingBase design. Resend remains the SMTP transport; the templates belong to
Supabase Auth. This is not a new email sender or a notification for the manual
voice-actor claim process.

## Generate and review

```sh
node scripts/build-auth-emails.mjs /tmp/dubbingbase-auth-emails
```

The output is one standalone HTML body per template and a `subjects.json` file
with each dashboard name and subject. There are no external images, tracking
pixels, scripts, or dependencies. The templates use neutral English, like the
current callback; a future localization pass should establish the recipient’s
language rather than assuming it from a login link or email address.

Preview (synthetic data, browser rendering, not an inbox capture):

![DubbingBase sign-in mail](assets/email-templates/sign-in.png)

![Mobile preview of the same sign-in mail](assets/email-templates/sign-in-mobile.png)

## Review and publish separately

1. In Supabase **Authentication → Email Templates**, back up the existing
   subjects and bodies before editing. Confirm **Site URL** is
   `https://dubbingbase.com` without a trailing slash. Do not copy SMTP secrets
   or tokens into the repository.
2. On a test project, copy each subject from `subjects.json` and paste its
   matching HTML. Keep the existing on/off settings for all security notices.
   This change does not enable new emails or change SMTP. Signup and magic
   link keep the [existing server callback](auth-email-links.md). Invitation,
   recovery, and email change preserve Supabase’s built-in link, not
   `/auth/confirm`; this proposal does not add a website password-reset or
   invitation flow. Reauthentication uses the code provided by Supabase.
3. Before any production change, send fresh test-project emails, confirm the
   actual inbox rendering, and verify signup and magic link in fresh browser
   sessions. Check the redirect and confirm that opening the landing page
   without pressing the button doesn’t consume the link. Verify the default
   invitation, password reset and email-change path separately before applying
   those three templates. If a flow is not supported on the website, keep its
   existing production template until that flow has been validated.
4. Only after approval, apply the reviewed templates to the production
   project. If Auth behavior changes, restore the saved subjects and bodies
   without changing the SMTP settings.

[Supabase Auth template reference](https://supabase.com/docs/guides/auth/auth-email-templates)
