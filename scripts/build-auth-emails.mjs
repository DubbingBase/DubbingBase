import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const verificationLink = "{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=email";
const providerLink = "{{ .ConfirmationURL }}";
const ignore = "If you didn’t request this, you can ignore this email.";
const securityNote = "If this wasn’t you, contact DubbingBase support.";
const support = "mailto:contact@dubbingbase.com";

const emails = [
  [
    "confirmation",
    "Confirm sign up",
    "Confirm your email address",
    "Confirm your email address to finish creating your DubbingBase account.",
    { link: verificationLink, label: "Confirm my email" },
    ignore,
  ],
  [
    "magic_link",
    "Magic Link",
    "Sign in to DubbingBase",
    "Use this one-time link to sign in to your DubbingBase account.",
    { link: verificationLink, label: "Sign in" },
    ignore,
  ],
  [
    "recovery",
    "Reset Password",
    "Reset your password",
    "A password reset was requested for your DubbingBase account.",
    { link: providerLink, label: "Continue with password reset" },
    ignore,
  ],
  [
    "invite",
    "Invite User",
    "You’re invited to DubbingBase",
    "You’ve been invited to join DubbingBase. Accept the invitation to get started.",
    { link: providerLink, label: "Accept invitation" },
    "If you weren’t expecting an invitation, you can ignore this email.",
  ],
  [
    "email_change",
    "Change Email Address",
    "Confirm an email address change",
    "A request was made to change the email address on your DubbingBase account.",
    { link: providerLink, label: "Confirm the change" },
    ignore,
  ],
  [
    "reauthentication",
    "Reauthentication",
    "Your verification code",
    "Enter this code on DubbingBase to confirm it’s you.",
    { code: "{{ .Token }}" },
    "Don’t share this code. If you didn’t request it, you can ignore this email.",
  ],
  [
    "password_changed_notification",
    "Password Changed",
    "Your password was changed",
    "The password for your DubbingBase account was changed.",
    null,
    securityNote,
  ],
  [
    "email_changed_notification",
    "Email Address Changed",
    "Your email address was changed",
    "The email address on your DubbingBase account was changed.",
    null,
    securityNote,
  ],
  [
    "phone_number_changed_notification",
    "Phone Number Changed",
    "Your phone number was changed",
    "The phone number on your DubbingBase account was changed.",
    null,
    securityNote,
  ],
  [
    "identity_linked_notification",
    "Identity Linked",
    "A sign-in method was added",
    "A new sign-in method was linked to your DubbingBase account.",
    null,
    securityNote,
  ],
  [
    "identity_unlinked_notification",
    "Identity Unlinked",
    "A sign-in method was removed",
    "A sign-in method was removed from your DubbingBase account.",
    null,
    securityNote,
  ],
  [
    "mfa_factor_enrolled_notification",
    "MFA Factor Enrolled",
    "A verification method was added",
    "A new two-step verification method was added to your DubbingBase account.",
    null,
    securityNote,
  ],
  [
    "mfa_factor_unenrolled_notification",
    "MFA Factor Unenrolled",
    "A verification method was removed",
    "A two-step verification method was removed from your DubbingBase account.",
    null,
    securityNote,
  ],
];

function render(title, message, action, note) {
  const button = action?.link
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0"><tr><td bgcolor="#0e7490" style="border-radius:8px"><a href="${action.link}" style="display:inline-block;border:12px solid #0e7490;padding:0 10px;color:#ffffff;background:#0e7490;text-decoration:none;font-size:16px;line-height:20px;font-weight:bold;border-radius:8px">${action.label}</a></td></tr></table>`
    : "";
  const code = action?.code
    ? `<p style="margin:24px 0;padding:14px 18px;background:#ecfeff;border:1px solid #a5f3fc;border-radius:8px;color:#082f49;font:700 26px/1.3 monospace;letter-spacing:4px">${action.code}</p>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} | DubbingBase</title>
</head>
<body bgcolor="#f8fafc" style="margin:0;padding:0;background:#f8fafc;color:#101828;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f8fafc" style="background:#f8fafc">
    <tr>
      <td align="center" style="padding:24px 12px">
        <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">
          <tr><td bgcolor="#171b24" style="padding:20px 24px;color:#f5f7fa;background:#171b24;border-radius:11px 11px 0 0;font-size:19px;line-height:24px;font-weight:bold"><span style="color:#67e8f9">Dubbing</span>Base</td></tr>
          <tr><td style="padding:28px 24px">
            <h1 style="margin:0 0 12px;color:#101828;font-size:24px;line-height:30px">${title}</h1>
            <p style="margin:0;color:#344054;font-size:16px;line-height:24px">${message}</p>
            ${button}
            ${code}
            <p style="margin:16px 0 0;color:#475467;font-size:14px;line-height:21px">${note}</p>
          </td></tr>
          <tr><td style="padding:16px 24px;background:#f1f5f9;border-top:1px solid #e2e8f0;border-radius:0 0 11px 11px;color:#475467;font-size:13px;line-height:20px">DubbingBase · <a href="${support}" style="color:#0e7490;text-decoration:underline">Contact support</a></td></tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>
`;
}

const output = process.argv[2];
if (!output || process.argv.length !== 3) {
  console.error("Usage: node scripts/build-auth-emails.mjs <output-directory>");
  process.exitCode = 1;
} else {
  await mkdir(output, { recursive: true });
  const subjects = [];
  for (const [id, dashboardLabel, title, message, action, note] of emails) {
    await writeFile(join(output, `${id}.html`), render(title, message, action, note));
    subjects.push({ id, dashboardLabel, subject: `DubbingBase: ${title}` });
  }
  await writeFile(join(output, "subjects.json"), `${JSON.stringify(subjects, null, 2)}\n`);
}
