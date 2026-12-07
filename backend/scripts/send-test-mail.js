// Sends one test email with the SMTP settings from backend/.env: npm run mail:test -- you@example.com
require("../lib/env");
const mailer = require("../lib/mailer");

const to = process.argv[2];
if (!to) {
  console.error("Usage: npm run mail:test -- you@example.com");
  process.exit(1);
}
if (!mailer.isConfigured()) {
  console.error("SMTP is not configured: fill SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM in backend/.env first.");
  process.exit(1);
}
const s = mailer.settings();
console.log(`Sending through ${s.host}:${s.port} (secure: ${s.secure}) as ${s.from} ...`);
mailer
  .sendMail({ to, subject: "SDU Smart Enrollment: test email", text: "Email sending works. Password reset links will arrive like this one." })
  .then((info) => console.log(`Sent. Server accepted: ${info.accepted.join(", ")}`))
  .catch((error) => {
    console.error(`Not sent: ${error.message}`);
    process.exit(1);
  });
