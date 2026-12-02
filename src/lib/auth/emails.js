/**
 * Account email templates and an unawaited send helper (Leeway rules 56, 64). Links are
 * built from BASE_URL only (Leeway rule 1) and carry `purpose=` (Brief v1 change 8), so the
 * verify page can post the purpose back. Copy names the wait and the expiry.
 */
import { getBaseUrl } from "../base-url.js";
import { sendMail } from "../mailer.js";
import { logger } from "../logger.js";
import { maskEmail } from "../redact.js";
import { TOKEN_TTL_MINUTES } from "./tokens.js";

const PRODUCT = "CareerPlans";

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function spaced(code) {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

function lifetime(purpose) {
  const minutes = TOKEN_TTL_MINUTES[purpose];
  return minutes >= 24 * 60 ? `${Math.round(minutes / (24 * 60))} days` : `${minutes} minutes`;
}

/**
 * Link for a token. Verify and invite go to /verify; reset goes to /reset.
 * @param {"VERIFY_EMAIL"|"INVITE"|"RESET_PASSWORD"} purpose
 * @param {string} token
 * @returns {string}
 */
export function tokenLink(purpose, token) {
  const page = purpose === "RESET_PASSWORD" ? "reset" : "verify";
  return `${getBaseUrl()}/${page}?token=${encodeURIComponent(token)}&purpose=${purpose}`;
}

function layout({ intro, button, link, code, footer }) {
  const text = [intro, "", `${button}: ${link}`, "", `Or enter this code: ${spaced(code)}`, "", footer].join("\n");
  const html =
    `<p>${escapeHtml(intro)}</p>` +
    `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;background:#1d4ed8;color:#fff;border-radius:8px;text-decoration:none">${escapeHtml(button)}</a></p>` +
    `<p>Or enter this code on the page that asked for it:</p>` +
    `<p style="font-size:28px;font-weight:700;letter-spacing:6px;font-family:ui-monospace,Menlo,monospace">${spaced(code)}</p>` +
    `<p style="color:#475569;font-size:14px">Or paste this link into your browser:<br>${escapeHtml(link)}</p>` +
    `<p style="color:#64748b;font-size:13px">${escapeHtml(footer)}</p>`;
  return { text, html };
}

/**
 * @param {{token:string, code:string}} t
 * @returns {{subject:string, text:string, html:string}}
 */
export function verifyEmailTemplate({ token, code }) {
  return {
    subject: `Confirm your email for ${PRODUCT}`,
    ...layout({
      intro: `Confirm this email address to finish creating your ${PRODUCT} account.`,
      button: "Confirm my email",
      link: tokenLink("VERIFY_EMAIL", token),
      code,
      footer: `The link and code work for ${lifetime("VERIFY_EMAIL")} and can be used once. If you didn't ask for this, ignore this email.`,
    }),
  };
}

/**
 * @param {{token:string, code:string}} t
 * @returns {{subject:string, text:string, html:string}}
 */
export function inviteTemplate({ token, code }) {
  return {
    subject: `An account was created for you on ${PRODUCT}`,
    ...layout({
      intro: `An administrator created a ${PRODUCT} account for you. Choose your username and password to start.`,
      button: "Set up my account",
      link: tokenLink("INVITE", token),
      code,
      footer: `The invite works for ${lifetime("INVITE")} and can be used once. If you weren't expecting it, ignore this email.`,
    }),
  };
}

/**
 * @param {{token:string, code:string}} t
 * @returns {{subject:string, text:string, html:string}}
 */
export function resetTemplate({ token, code }) {
  return {
    subject: `Reset your ${PRODUCT} password`,
    ...layout({
      intro: `Someone asked to reset the password for your ${PRODUCT} account.`,
      button: "Choose a new password",
      link: tokenLink("RESET_PASSWORD", token),
      code,
      footer: `The link and code work for ${lifetime("RESET_PASSWORD")} and can be used once. Resetting signs you out on every device. If you didn't ask for this, ignore this email; your password stays the same.`,
    }),
  };
}

/** @returns {{subject:string, text:string, html:string}} sent instead of a token when the account exists (Brief v1 change 9) */
export function alreadyHaveAccountTemplate() {
  const base = getBaseUrl();
  const text = [
    `Someone tried to create a ${PRODUCT} account with this email address, but you already have one.`,
    "",
    `Sign in: ${base}/login`,
    `Forgot your password? Reset it: ${base}/forgot`,
    "",
    "If this wasn't you, ignore this email. Nothing has changed.",
  ].join("\n");
  const html =
    `<p>Someone tried to create a ${PRODUCT} account with this email address, but you already have one.</p>` +
    `<p><a href="${escapeHtml(`${base}/login`)}">Sign in</a> or <a href="${escapeHtml(`${base}/forgot`)}">reset your password</a>.</p>` +
    `<p style="color:#64748b;font-size:13px">If this wasn't you, ignore this email. Nothing has changed.</p>`;
  return { subject: `You already have a ${PRODUCT} account`, text, html };
}

/**
 * Send without awaiting (Leeway rule 56); failures are logged with their classified remedy.
 * @param {string} to address as entered
 * @param {{subject:string, text:string, html?:string}} message
 * @param {string} kind constant label for the log ("verify", "invite", "reset", "existing")
 * @returns {void}
 */
export function sendAccountEmail(to, message, kind) {
  sendMail({ to, ...message })
    .then((result) => {
      if (result.error) {
        logger.error("email", "Account email could not be delivered", {
          kind, reason: result.error, remedy: result.hint, detail: result.detail, elapsedMs: result.elapsedMs, to: maskEmail(to),
        });
      }
    })
    .catch((err) => logger.error("email", "Account email send threw unexpectedly", { kind, detail: err?.message }));
}
