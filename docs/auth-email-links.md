# Supabase Auth email links

DubbingBase uses a server-side session. A link using only the default
`{{ .ConfirmationURL }}` can send the browser to the homepage with session
tokens in the URL fragment, without establishing the site's session.

After deploying the website callback:

1. In Supabase **Authentication → URL Configuration**, set **Site URL** to
   the deployment's canonical HTTPS origin (production: `https://dubbingbase.com`,
   without a trailing slash).
2. In **Authentication → Email Templates**, update the link in both **Confirm
   signup** and **Magic Link** to:

   ```html
   <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=email"
     >Continue to DubbingBase</a
   >
   ```

   Deploy the callback first, and keep the existing subject and copy as desired.
   Do not change recovery, invitation, or address-change templates as part of this rollout.

3. Generate **fresh** messages. In a separate browser session, open each link,
   click **Continue to DubbingBase**, then check that the profile page is
   signed in and remains signed in after reload. Confirm that reusing the link
   does not establish a second session. The initial page load does not use up
   the token, so a mail preview cannot confirm it just by visiting the link.

The callback sends `Cache-Control: no-store`, suppresses the referrer, and
has a fixed same-site redirect. Never paste an active link in tickets or
logs. This change does not require changing Resend/SMTP credentials.

See [DubbingBase Auth email templates](auth-email-templates.md) for the branded
designs and their separate rollout checklist.
