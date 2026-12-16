import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderAuthEmail } from "./lib/auth-email-layout.mjs";

const verificationLink = "{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=email";
const providerLink = "{{ .ConfirmationURL }}";
const ignore = "If you didn’t request this, you can ignore this email.";
const securityNote = "If this wasn’t you, contact DubbingBase support.";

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

const output = process.argv[2];
if (!output || process.argv.length !== 3) {
  console.error("Usage: node scripts/build-auth-emails.mjs <output-directory>");
  process.exitCode = 1;
} else {
  await mkdir(output, { recursive: true });
  const subjects = [];
  for (const [id, dashboardLabel, title, message, action, note] of emails) {
    await writeFile(join(output, `${id}.html`), renderAuthEmail(title, message, action, note));
    subjects.push({ id, dashboardLabel, subject: `DubbingBase: ${title}` });
  }
  await writeFile(join(output, "subjects.json"), `${JSON.stringify(subjects, null, 2)}\n`);
}
