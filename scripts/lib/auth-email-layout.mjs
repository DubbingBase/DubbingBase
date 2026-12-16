// Dark theme values from apps/website/src/assets/main.css. Inline them so
// mail clients that strip the document head still render the brand colors.
const palette = {
  background: "#10131a",
  surface: "#171b24",
  raised: "#202632",
  border: "#293241",
  text: "#f5f7fa",
  secondary: "#d0d5dd",
  muted: "#aab4c2",
  accent: "#67e8f9",
  onAccent: "#082f49",
};
const font = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const logo = "https://dubbingbase.com/favicon-96x96.png";
const webfont = "https://fonts.gstatic.com/s/inter/v21/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2";
const support = "mailto:contact@dubbingbase.com";

export function renderAuthEmail(title, message, action, note) {
  const button = action?.link
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0"><tr><td bgcolor="${palette.accent}" style="border-radius:8px"><a href="${action.link}" style="display:inline-block;border:12px solid ${palette.accent};padding:0 10px;color:${palette.onAccent};background:${palette.accent};text-decoration:none;font-size:16px;line-height:20px;font-weight:700;border-radius:8px">${action.label}</a></td></tr></table>`
    : "";
  const code = action?.code
    ? `<p style="margin:24px 0;padding:14px 18px;background:${palette.raised};border:1px solid ${palette.border};border-radius:8px;color:${palette.accent};font:700 26px/1.3 monospace;letter-spacing:4px">${action.code}</p>`
    : "";
  const actionMarkup = [button, code]
    .filter(Boolean)
    .map((markup) => `            ${markup}\n`)
    .join("");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>${title} | DubbingBase</title>
  <!--[if !mso]><!-->
  <style>
    @font-face { font-family: Inter; src: url('${webfont}') format('woff2'); font-style: normal; font-weight: 400 700; font-display: swap; }
  </style>
  <!--<![endif]-->
</head>
<body bgcolor="${palette.background}" style="margin:0;padding:0;background:${palette.background};color:${palette.text};font-family:${font}">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${palette.background}" style="background:${palette.background};font-family:${font}">
    <tr>
      <td align="center" style="padding:24px 12px">
        <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${palette.surface}" style="max-width:560px;background:${palette.surface};border:1px solid ${palette.border};border-radius:12px">
          <tr><td style="padding:18px 24px;border-bottom:1px solid ${palette.border}">
            <table role="presentation" cellspacing="0" cellpadding="0">
              <tr>
                <td width="36" valign="middle"><img src="${logo}" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px"></td>
                <td valign="middle" style="padding-left:12px;color:${palette.text};font-size:20px;line-height:24px;font-weight:700;letter-spacing:-0.4px">DubbingBase</td>
              </tr>
            </table>
          </td></tr>
          <tr><td style="padding:28px 24px">
            <h1 style="margin:0 0 12px;color:${palette.text};font-size:24px;line-height:30px;font-weight:700;letter-spacing:-0.45px">${title}</h1>
            <p style="margin:0;color:${palette.secondary};font-size:16px;line-height:24px">${message}</p>
${actionMarkup}            <p style="margin:16px 0 0;color:${palette.muted};font-size:14px;line-height:21px">${note}</p>
          </td></tr>
          <tr><td style="padding:16px 24px;background:${palette.raised};border-top:1px solid ${palette.border};border-radius:0 0 11px 11px;color:${palette.muted};font-size:13px;line-height:20px">DubbingBase · <a href="${support}" style="color:${palette.accent};text-decoration:underline">Contact support</a></td></tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>
`;
}
