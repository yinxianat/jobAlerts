/**
 * Error code → user copy + recovery action: the single source of error
 * wording in the UI (Brief decision 14, plan §22, UX-SPEC §4.6 and §5).
 * Structure adapted from AhaReading src/lib/client/errors.js on 2026-11-27.
 *
 * Every code in the API contract, the source-error catalogue (plan §10.4)
 * and the UX copy has an entry. Components pick buttons from `recovery`;
 * a code we don't know still shows the server's message plus "Try again",
 * so the user is never left with red and no button (UX principle 2).
 */

export const GENERIC_ERROR = "Something went wrong on our side. Please try again.";

/**
 * Recovery kinds and their default button labels. `edit` means the form the
 * user is on is the fix (the message names it); `later` means waiting is the
 * only fix and no button is shown beyond the caller's own.
 */
export const RECOVERY_LABELS = {
  retry: "Try again",
  reload: "Reload",
  signin: "Sign in again",
  signin_plain: "Sign in",
  new_link: "Send a new one",
  new_code: "Send a new code",
  verify_again: "Verify again",
  reset_password: "Reset your password",
  open_existing: "Open",
  add_anyway: "Add anyway",
  back: "Go back",
  dismiss: "Dismiss",
  edit: null,
  later: null,
};

/**
 * @typedef {object} CopyEntry
 * @property {string|((v:object) => string)} message may contain "{countdown}"
 * @property {"info"|"warning"|"danger"|"neutral"} [tone]
 * @property {keyof typeof RECOVERY_LABELS} recovery
 * @property {string} [label] button label override
 * @property {boolean} [preferServer] use the server's message when it has one (it names the fix)
 */

const minutes = (v) => Math.max(1, Math.ceil((Number(v.retryAfter) || 900) / 60));
const plural = (n, one, many) => (n === 1 ? one : many);

/** Source error codes (plan §10.4 and Brief v1 change 23): the flag copy. */
export const SOURCE_COPY = {
  not_found: () => "Link broken: this hiring page no longer exists.",
  redirected_away: (v) => (v.host ? `This page now redirects to ${v.host}.` : "This page now redirects somewhere else."),
  platform_changed: (v) =>
    v.from && v.to ? `${v.company || "This company"} moved from ${v.from} to ${v.to}.` : `${v.company || "This company"} moved to a different hiring platform.`,
  blocked: () => "The site blocked our check.",
  needs_browser: () => "This page needs a browser to read. We can't check it yet.",
  timeout: () => "Couldn't check today; will retry.",
  network: () => "Couldn't check today; will retry.",
  server_error: () => "Couldn't check today; will retry.",
  suspicious_drop: (v) =>
    v.from != null && v.to != null
      ? `${v.company || "This company"} went from ${v.from} roles to ${v.to} overnight. That's unusual, so we didn't mark anything closed.`
      : `${v.company || "This company"}'s role count dropped sharply overnight. That's unusual, so we didn't mark anything closed.`,
  parse_error: () => "We couldn't read this page's format.",
  incomplete_check: () => "We could only read part of this page today.",
  admin_paused: () => "CareerPlans has paused checks of this page for now.",
  not_found_or_empty: (v) =>
    v.id ? `We found no open roles for "${v.id}". Check the company name in the link.` : "We found no open roles there. Check the company name in the link.",
  url_blocked: () => "That address can't be checked. Use a public https:// link.",
  not_a_job_board: () => "We couldn't find job listings on that page. Try the page that lists open roles (often /careers or /jobs).",
  rate_limited: () => "The site asked us to slow down. We'll try again later.",
  ai_unavailable: () => "We couldn't read this page today. We'll try again tomorrow.",
  too_large: () => "This hiring page is too large for us to read.",
  not_configured: () => "We can't check this hiring page right now. The administrator has been told.",
  unsupported_platform: (v) => `This page uses ${v.platform || "a hiring system"}, which CareerPlans can't read yet.`,
};

/** Probe errors (plan §25 E6/E7) shown on the Add company card. */
const PROBE_NOT_A_BOARD = "We couldn't find job listings on that page. Try the page that lists open roles (often /careers or /jobs).";

/** R2-15 (PO-10): how a non-expert finds a page we can read. Shown under the link field and on probe errors. */
export const PROBE_SUPPORTED_SITES = "We can read job lists hosted on Greenhouse, Lever, Ashby, SmartRecruiters and USAJOBS.";
export const PROBE_TIP = "Tip: on the company's careers page, click \"See open jobs\". If the address changes to one of those sites, paste that address.";

/** @type {Record<string, CopyEntry>} */
const COPY = {
  // ── Generic and transport ──
  invalid_input: { message: "Check what you entered and try again.", tone: "danger", recovery: "edit", preferServer: true },
  unauthenticated: { message: "Your session ended.", tone: "info", recovery: "signin" },
  forbidden: { message: "You don't have access to that.", tone: "danger", recovery: "back" },
  bad_origin: { message: "This request was blocked for your safety. Reload the page and try again.", tone: "danger", recovery: "reload" },
  not_found: { message: "We can't find that. It may have been removed.", tone: "danger", recovery: "back" },
  conflict: { message: "That changed while you were looking. Reload to see the latest.", tone: "warning", recovery: "reload", preferServer: true },
  payload_too_large: { message: "That's too long. Shorten it and try again.", tone: "danger", recovery: "edit" },
  rate_limited: { message: "You're going a bit fast. You can try again in {countdown}.", tone: "warning", recovery: "retry" },
  server_error: { message: GENERIC_ERROR, tone: "danger", recovery: "retry" },
  internal_error: { message: GENERIC_ERROR, tone: "danger", recovery: "retry" },
  service_unavailable: { message: "CareerPlans is having trouble right now. Try again in a minute.", tone: "warning", recovery: "retry" },
  unavailable: { message: "This part couldn't be loaded right now.", tone: "warning", recovery: "retry" },
  offline: { message: "You're offline. Changes won't save until you reconnect.", tone: "warning", recovery: "retry" },
  timeout: { message: "That took too long. Trying again usually works.", tone: "danger", recovery: "retry" },
  aborted: { message: "Cancelled.", tone: "neutral", recovery: "retry" },
  cancelled: { message: "Cancelled.", tone: "neutral", recovery: "retry" },
  work_failed: { message: "That didn't finish. Trying again usually works.", tone: "danger", recovery: "retry", preferServer: true },
  cross_site_blocked: { message: "This request came from another website, so it was blocked. Open CareerPlans directly and try again.", tone: "danger", recovery: "reload" },
  too_many_active: { message: "You have 10 tasks running. Wait for one to finish, then try again.", tone: "warning", recovery: "retry" },
  too_many_active_work: { message: "You have 10 tasks running. Wait for one to finish, then try again.", tone: "warning", recovery: "retry" },
  work_not_cancellable: { message: "This task has already finished, so it can't be cancelled.", tone: "info", recovery: "dismiss" },
  work_not_retryable: { message: "Only failed or cancelled tasks can be retried.", tone: "info", recovery: "dismiss" },
  work_timeout: { message: "This took too long, so we stopped it. Try again.", tone: "warning", recovery: "retry" },
  work_cancelled: { message: "Cancelled.", tone: "neutral", recovery: "retry" },
  worker_shutdown: { message: "The background worker restarted. Your task will run again shortly.", tone: "info", recovery: "retry" },
  no_handler: { message: "This kind of task can't run yet. Tell the person who runs CareerPlans.", tone: "danger", recovery: "back" },
  work_limit: { message: "You have 10 tasks running. Wait for one to finish, then try again.", tone: "warning", recovery: "retry" },

  // ── Auth (UX §5) ──
  registration_closed: {
    message: "Registration is closed right now. If you were invited, use the link in your invite email.",
    tone: "info",
    recovery: "signin_plain",
  },
  link_expired: { message: "This link has expired.", tone: "danger", recovery: "new_link" },
  link_used: { message: "This link was already used.", tone: "info", recovery: "signin_plain" },
  link_invalid: { message: "This link isn't valid. Request a new one.", tone: "danger", recovery: "new_link" },
  code_invalid: {
    message: (v) =>
      Number.isFinite(v.attemptsLeft)
        ? `That code isn't right. ${v.attemptsLeft} ${plural(v.attemptsLeft, "attempt", "attempts")} left.`
        : "That code isn't right. Check the email and try again.",
    tone: "danger",
    recovery: "edit",
  },
  code_locked: { message: "Too many attempts.", tone: "danger", recovery: "new_code" },
  username_taken: {
    message: (v) =>
      v.suggestions?.length >= 2
        ? `That username is taken. Try ${v.suggestions[0]} or ${v.suggestions[1]}.`
        : v.suggestions?.length === 1
          ? `That username is taken. Try ${v.suggestions[0]}.`
          : "That username is taken. Try another one.",
    tone: "danger",
    recovery: "edit",
  },
  already_set_up: { message: "This account is already set up. Sign in with your username and password.", tone: "info", recovery: "signin_plain" },
  invalid_credentials: { message: "That username and password don't match. Try again or reset your password.", tone: "danger", recovery: "edit" },
  account_locked: { message: (v) => `Too many attempts. Try again in ${minutes(v)} ${plural(minutes(v), "minute", "minutes")}, or reset your password.`, tone: "warning", recovery: "reset_password" },
  account_disabled: { message: "This account is turned off. Ask the person who runs CareerPlans to turn it back on.", tone: "danger", recovery: "edit" },
  weak_password: { message: "Choose a stronger password: at least 10 characters, not a common one.", tone: "danger", recovery: "edit", preferServer: true },
  password_too_common: { message: "That password is too common. Choose another one.", tone: "danger", recovery: "edit", preferServer: true },
  wrong_password: { message: "Your current password isn't right.", tone: "danger", recovery: "edit" },
  invalid_password: { message: "Your current password isn't right.", tone: "danger", recovery: "edit" },
  last_admin: { message: "You're the last admin. Make someone else an admin first.", tone: "warning", recovery: "dismiss" },
  email_taken: { message: "An account with that email already exists.", tone: "danger", recovery: "edit" },
  user_exists: { message: "An account with that email already exists.", tone: "danger", recovery: "edit" },
  confirm_required: { message: "Type DELETE to confirm.", tone: "danger", recovery: "edit" },
  setup_expired: { message: "This setup link timed out.", tone: "danger", recovery: "verify_again" },
  no_pending_invite: { message: "This account has no pending invite. It may already be set up.", tone: "info", recovery: "dismiss" },
  invite_revoked: { message: "This invite was withdrawn. Ask for a new one.", tone: "danger", recovery: "signin_plain" },

  // ── Companies and sources (plan §8, §10.4, §25 E6/E7) ──
  already_watching: { message: (v) => (v.company ? `You're already watching ${v.company}.` : "You're already watching this company."), tone: "info", recovery: "open_existing" },
  source_belongs_to_other_company: { message: "That hiring page belongs to a different company in CareerPlans. Open that company to watch it.", tone: "warning", recovery: "open_existing" },
  too_many_companies: { message: "You're watching the most companies allowed (150). Remove one to add another.", tone: "warning", recovery: "back" },
  feed_extra_used: { message: "You've already asked for more questions today. New questions come tomorrow.", tone: "info", recovery: "dismiss" },
  polish_daily_limit: { message: "You've used today's 20 AI drafts. You can draft again tomorrow. Your stories and drafts are saved.", tone: "info", recovery: "later" },
  polish_round_limit: { message: "This draft has had 6 rounds. Save it or discard it, then start again.", tone: "info", recovery: "dismiss" },
  polish_unresolved: { message: "Resolve each highlighted claim first: keep it or remove it.", tone: "warning", recovery: "dismiss" },
  ai_story_unavailable: { message: "AI help isn't available on your account today. An administrator can turn it on.", tone: "info", recovery: "dismiss" },
  answer_limit: { message: "This story has 30 saved answers, the most allowed. Delete one you no longer need to add another.", tone: "warning", recovery: "dismiss" },
  coach_daily_limit: { message: "You've used today's coach requests. You can continue tomorrow. Your answers are saved.", tone: "info", recovery: "later" },
  practice_daily_limit: { message: "You've used today's English coach requests. You can keep practicing what you have, and ask again tomorrow.", tone: "info", recovery: "later" },
  rephrase_daily_limit: { message: "You've used today's 30 AI rephrases. Your words are still here: you can edit and save them yourself, and rephrase again tomorrow.", tone: "info", recovery: "later" },
  cart_full: { message: "Your cart has 8 cards, the most at once. Finish or remove one to add another.", tone: "info", recovery: "dismiss" },
  sample_daily_limit: { message: "You've made today's 20 sample answers. You can make more tomorrow. Your saved samples are still here.", tone: "info", recovery: "later" },
  avatars_daily_limit: { message: "You've asked for sample stories 15 times today. You can ask for more tomorrow. Your saved people and stories are still here.", tone: "info", recovery: "later" },
  avatars_failed: { message: "We couldn't make your sample stories. Try again.", tone: "warning", recovery: "retry" },
  avatars_person_gone: { message: "That person isn't in your sample stories any more. Pick someone else.", tone: "info", recovery: "dismiss" },
  avatars_story_gone: { message: "That story isn't there any more. Pick another story.", tone: "info", recovery: "dismiss" },
  prep_not_found: { message: "We can't find that job prep. It may have been deleted.", tone: "danger", recovery: "back" },
  prep_part_gone: { message: "That candidate or question isn't there any more. Reload the page.", tone: "info", recovery: "reload" },
  prep_daily_limit: { message: "You've made 20 job prep requests today. You can make more tomorrow.", tone: "warning", recovery: "later" },
  prep_full: { message: "You have 20 job preps saved. Delete one to make another.", tone: "info", recovery: "dismiss" },
  prep_failed: { message: "We couldn't finish this job prep. Try again.", tone: "warning", recovery: "retry" },
  prep_stopped: { message: "You stopped this job prep before it was ready. Make it again when you're ready.", tone: "info", recovery: "retry" },
  talk_room_not_found: { message: "We can't find that talk room. It may have been deleted.", tone: "danger", recovery: "back" },
  talk_not_found: { message: "We can't find that talk. It may be older than 30 days.", tone: "info", recovery: "reload" },
  talk_rooms_full: { message: "You have 5 talk rooms, the most allowed. Delete one to make another.", tone: "info", recovery: "dismiss" },
  talk_daily_limit: { message: "You've asked for 30 talk rounds today. You can read today's talks, and ask more tomorrow.", tone: "info", recovery: "later" },
  talk_busy: { message: "They're still talking. Wait for this round to finish, then send your message.", tone: "info", recovery: "dismiss" },
  talk_full: { message: "You've sent 15 messages in this talk, the most for one day. Tomorrow's talk is a fresh start.", tone: "info", recovery: "dismiss" },
  talk_failed: { message: "We couldn't write this talk. Try again.", tone: "warning", recovery: "retry" },
  talk_stopped: { message: "You stopped this talk before it started. Start it again when you're ready.", tone: "info", recovery: "retry" },
  avatars_full: { message: "You have the most sample people and stories allowed (12 people, 15 stories each). Make a new set to start over.", tone: "info", recovery: "dismiss" },
  avatars_busy: { message: "New sample stories are being written. Wait until they're ready, or cancel, then try again.", tone: "info", recovery: "dismiss" },
  ai_track_unavailable: { message: "AI engineering stories are for people with an AI role or goal. Add an AI goal or skill to see them.", tone: "info", recovery: "dismiss" },
  practice_changed: { message: "Your English version changed since you checked. Check again to save your score.", tone: "info", recovery: "dismiss" },
  phrase_limit: { message: "You have 500 saved phrases, the most allowed. Delete some you know well to add more.", tone: "warning", recovery: "dismiss" },
  ai_not_configured: { message: "AI isn't set up on this server yet. The administrator needs to add the Anthropic API key.", tone: "warning", recovery: "dismiss" },
  story_limit: { message: "You have 300 stories, the most allowed. Delete one you no longer need to add another.", tone: "warning", recovery: "dismiss" },
  generic_page_limit: { message: "Accounts without AI can watch up to 5 general careers pages. Remove one, or ask the administrator to turn on AI for your account.", tone: "warning", recovery: "dismiss" },
  source_limit: { message: "You can add up to 10 hiring pages to one company. Remove one to add another.", tone: "warning", recovery: "dismiss" },
  watch_limit: { message: "You're watching the most companies allowed (150). Remove one to add another.", tone: "warning", recovery: "back" },
  invalid_url: { message: "Check the link. It should start with https://", tone: "danger", recovery: "edit" },
  url_blocked: { message: SOURCE_COPY.url_blocked(), tone: "danger", recovery: "edit" },
  not_a_job_board: { message: PROBE_NOT_A_BOARD, tone: "danger", recovery: "edit" },
  unsupported_platform: { message: PROBE_NOT_A_BOARD, tone: "danger", recovery: "edit", preferServer: true },
  no_jobs_found: { message: PROBE_NOT_A_BOARD, tone: "danger", recovery: "edit" },
  not_found_or_empty: { message: (v) => SOURCE_COPY.not_found_or_empty(v), tone: "warning", recovery: "add_anyway", preferServer: true },
  probe_invalid: { message: "That check result has expired. Check the page again.", tone: "warning", recovery: "retry" },
  probe_not_ready: { message: "We're still checking that page. Try again in a moment.", tone: "warning", recovery: "retry" },
  redirected_away: { message: (v) => SOURCE_COPY.redirected_away(v), tone: "warning", recovery: "edit" },
  platform_changed: { message: (v) => SOURCE_COPY.platform_changed(v), tone: "warning", recovery: "edit" },
  blocked: { message: SOURCE_COPY.blocked(), tone: "warning", recovery: "edit" },
  needs_browser: { message: SOURCE_COPY.needs_browser(), tone: "warning", recovery: "edit" },
  network: { message: "We couldn't reach that site. Check the link, or try again later.", tone: "warning", recovery: "retry" },
  suspicious_drop: { message: (v) => SOURCE_COPY.suspicious_drop(v), tone: "warning", recovery: "retry" },
  parse_error: { message: SOURCE_COPY.parse_error(), tone: "warning", recovery: "retry" },
  source_inactive: { message: "This hiring page is no longer checked.", tone: "neutral", recovery: "back" },
  probe_failed: { message: "That page didn't pass the check. Fix the link and check it again.", tone: "danger", recovery: "edit", preferServer: true },
  no_sources: { message: "You're not watching any hiring pages yet. Add a company first.", tone: "info", recovery: "back" },
  too_large: { message: "This hiring page is too large for us to read.", tone: "warning", recovery: "edit" },
  incomplete_check: { message: SOURCE_COPY.incomplete_check(), tone: "warning", recovery: "retry" },
  not_configured: { message: SOURCE_COPY.not_configured(), tone: "warning", recovery: "retry" },

  // ── Checks ──
  poll_ceiling: { message: "This check is taking much longer than usual.", tone: "warning", recovery: "retry", label: "Check now" },
  poll_stalled: { message: "This check is taking much longer than usual.", tone: "warning", recovery: "retry", label: "Check now" },
  check_in_progress: { message: "A check is already running. Its progress shows here.", tone: "info", recovery: "dismiss" },

  // ── AI (plan §25 E11–E13; shown in 1a only through me.aiUsage, but kept complete) ──
  research_unavailable: { message: "AI research isn't available on your account today. An administrator can turn it on.", tone: "info", recovery: "dismiss" },
  facts_recheck_too_soon: { message: "These facts were checked in the last 24 hours. Try again tomorrow.", tone: "info", recovery: "dismiss" },
  relink_not_offered: { message: "This hiring page is working, so there's no new link to look for.", tone: "info", recovery: "dismiss" },
  research_incomplete: { message: "The search didn't finish. Try again in a minute.", tone: "warning", recovery: "retry" },
  research_found_nothing: { message: "We couldn't find a verified hiring page. Paste the link if you have it.", tone: "info", recovery: "edit" },
  ai_budget_reached: { message: "You've used today's AI allowance. It resets at midnight Pacific.", tone: "warning", recovery: "later" },
  ai_refusal: { message: "This request couldn't be completed. Try rephrasing.", tone: "info", recovery: "edit" },
  ai_refused: { message: "This request couldn't be completed. Try rephrasing.", tone: "info", recovery: "edit" },
  invalid_output: { message: "We couldn't produce a usable result. Try again.", tone: "warning", recovery: "retry" },
  ai_unavailable: { message: "The AI service is busy. Try again in a minute.", tone: "warning", recovery: "retry" },
  ai_infrastructure: { message: "The AI service is busy. Try again in a minute.", tone: "warning", recovery: "retry" },
  ai_invalid_output: { message: "The AI's answer didn't come out right. Trying again usually works.", tone: "warning", recovery: "retry" },
  ai_timeout: { message: "That took too long and was stopped.", tone: "warning", recovery: "retry" },
  ai_busy: { message: "Another AI request of yours is still running. Try again when it finishes.", tone: "warning", recovery: "retry" },
};

/** Per-context overrides (same code, different situation). */
const CONTEXT_COPY = {
  login: {
    rate_limited: { message: "Too many sign-in attempts. Try again in {countdown}.", tone: "warning", recovery: "retry" },
    unauthenticated: COPY.invalid_credentials,
    offline: { message: "You're offline. Connect to the internet to sign in.", tone: "warning", recovery: "retry" },
  },
  register: {
    rate_limited: { message: "We've sent several emails already. Try again in {countdown}.", tone: "warning", recovery: "retry" },
    offline: { message: "You're offline. Connect to the internet, then send the email again.", tone: "warning", recovery: "retry" },
  },
  code: {
    rate_limited: { message: "Too many attempts. Try again in {countdown}.", tone: "warning", recovery: "retry" },
    link_expired: { message: "This code has expired.", tone: "danger", recovery: "new_code" },
    link_used: { message: "This code was already used.", tone: "info", recovery: "signin_plain" },
    link_invalid: { message: "That code doesn't match this email. Check both, or send a new code.", tone: "danger", recovery: "new_code" },
    offline: { message: "You're offline. Connect to the internet, then enter the code again.", tone: "warning", recovery: "retry" },
  },
  setup: {
    unauthenticated: COPY.setup_expired,
    forbidden: COPY.setup_expired,
  },
  probe: {
    not_found: { message: "We couldn't find a hiring page at that link. Check it, or paste the page that lists open roles.", tone: "danger", recovery: "edit" },
    timeout: { message: "That site took too long to answer. Try again, or paste a different link.", tone: "warning", recovery: "retry" },
    server_error: { message: "That site had an error when we checked it. Try again later.", tone: "warning", recovery: "retry" },
    rate_limited: { message: "You've checked a lot of links. You can check another in {countdown}.", tone: "warning", recovery: "retry" },
    not_a_job_board: { message: `${PROBE_NOT_A_BOARD} ${PROBE_TIP}`, tone: "danger", recovery: "edit" },
    no_jobs_found: { message: `${PROBE_NOT_A_BOARD} ${PROBE_TIP}`, tone: "danger", recovery: "edit" },
    needs_browser: { message: `${SOURCE_COPY.needs_browser()} ${PROBE_TIP}`, tone: "warning", recovery: "edit" },
  },
  // Phase 2 research (F1 search, F2 facts, F3 relink). Same codes, situation-specific copy.
  search: {
    rate_limited: { message: "You can run 10 searches an hour. You can search again in {countdown}.", tone: "warning", recovery: "retry" },
    research_unavailable: { message: "AI search isn't available on your account right now. You can still paste a link to the company's hiring page.", tone: "info", recovery: "later" },
    invalid_input: { message: "Check the name, city and state, then search again.", tone: "danger", recovery: "edit", preferServer: true },
    research_incomplete: { message: "The search didn't finish. Try again in a minute.", tone: "warning", recovery: "retry" },
  },
  relink: {
    rate_limited: { message: "You can look for fresh links 10 times an hour. Try again in {countdown}.", tone: "warning", recovery: "retry" },
    research_unavailable: { message: "AI search isn't available on your account right now. You can still paste a new link.", tone: "info", recovery: "later" },
    relink_not_offered: { message: "Find fresh link is only offered when a page is broken or outdated.", tone: "info", recovery: "dismiss" },
    not_found: { message: "You're no longer watching this hiring page. Reload the page.", tone: "warning", recovery: "reload" },
  },
  facts: {
    check_in_progress: { message: "Facts research for this company is already running. Check back in a minute.", tone: "info", recovery: "dismiss" },
    not_found: { message: "Watch this company to research its facts.", tone: "info", recovery: "dismiss" },
    research_unavailable: { message: "AI research isn't available on your account today. An administrator can turn it on.", tone: "info", recovery: "dismiss" },
    invalid_input: { message: "There's no pending change for this company. Refresh the page.", tone: "info", recovery: "reload", preferServer: true },
  },
  check_now: {
    rate_limited: { message: "You checked recently. You can check again in {countdown}.", tone: "warning", recovery: "retry" },
  },
  source_retry: {
    rate_limited: { message: "This page was retried recently. You can retry it again in {countdown}.", tone: "warning", recovery: "retry" },
  },
  save: {
    offline: { message: "You're offline. Changes won't save until you reconnect.", tone: "warning", recovery: "retry" },
  },
  load: {
    offline: { message: "You're offline. Reconnect to load this.", tone: "warning", recovery: "retry" },
  },
  delete_account: {
    invalid_credentials: { message: "That password isn't right.", tone: "danger", recovery: "edit" },
    invalid_input: { message: "Enter your password to delete your account.", tone: "danger", recovery: "edit" },
  },
};

/** Every code that has client copy (the catalogue-completeness test reads this). */
export const KNOWN_CODES = Object.freeze(Object.keys(COPY));

/**
 * @param {string} code
 * @returns {boolean}
 */
export function hasCopy(code) {
  return Object.prototype.hasOwnProperty.call(COPY, code) || Object.prototype.hasOwnProperty.call(SOURCE_COPY, code);
}

/**
 * @typedef {object} ErrorView
 * @property {string} code
 * @property {"info"|"warning"|"danger"|"neutral"} tone
 * @property {string} message may contain "{countdown}"
 * @property {number|null} retryAfter seconds before "Try again" enables
 * @property {boolean} waitForOnline the retry button waits for the `online` event
 * @property {keyof typeof RECOVERY_LABELS} recovery
 * @property {string|null} actionLabel the recovery button's label (null = none)
 * @property {string|null} field the input to mark invalid
 */

/**
 * @param {{code?:string, message?:string, status?:number, retryAfter?:number|null, field?:string|null, data?:any}} err an ApiError or `{code, message}`
 * @param {string} [context] login | register | code | setup | probe | search | relink | facts | check_now | source_retry | save | load | settings | admin
 * @returns {ErrorView}
 */
export function describeError(err, context = "load") {
  let code = err?.code || "server_error";
  // A wrong code with no tries left behaves like a locked code: the only fix is a new one.
  if (code === "code_invalid" && Number(err?.data?.attemptsLeft) === 0 && err?.data?.attemptsLeft !== null) code = "code_locked";
  const serverMessage = typeof err?.message === "string" && err.message !== code ? err.message.trim() : "";
  const data = err?.data && typeof err.data === "object" ? err.data : {};
  const vars = {
    ...data,
    retryAfter: err?.retryAfter ?? data.retryAfter ?? null,
    attemptsLeft: Number.isFinite(Number(data.attemptsLeft)) && data.attemptsLeft !== null ? Number(data.attemptsLeft) : undefined,
    suggestions: Array.isArray(data.suggestions) ? data.suggestions.filter((s) => typeof s === "string") : [],
  };
  const entry = CONTEXT_COPY[context]?.[code] || COPY[code];
  let message;
  let tone;
  let recovery;
  let label;
  if (entry) {
    const fromCatalogue = typeof entry.message === "function" ? entry.message(vars) : entry.message;
    message = entry.preferServer && serverMessage ? serverMessage : fromCatalogue;
    tone = entry.tone || "danger";
    recovery = entry.recovery;
    label = entry.label;
  } else if (SOURCE_COPY[code]) {
    message = serverMessage || SOURCE_COPY[code](vars);
    tone = "warning";
    recovery = "retry";
  } else {
    // Unknown code: a 4xx message from the server names the fix; otherwise generic.
    const clientError = err?.status >= 400 && err?.status < 500;
    message = clientError && serverMessage ? serverMessage : GENERIC_ERROR;
    tone = "danger";
    recovery = "retry";
  }
  const needsCountdown = message.includes("{countdown}");
  const retryAfter = vars.retryAfter ? Math.ceil(Number(vars.retryAfter)) : needsCountdown ? 30 : null;
  return {
    code,
    tone,
    message,
    retryAfter: Number.isFinite(retryAfter) ? retryAfter : null,
    waitForOnline: code === "offline",
    recovery,
    actionLabel: label ?? RECOVERY_LABELS[recovery] ?? null,
    field: err?.field || null,
  };
}

/**
 * The flag sentence for a source error code (FlagCard fallback when the API
 * sends no message).
 * @param {string} code
 * @param {{company?:string, host?:string, from?:any, to?:any, id?:string}} [vars]
 * @returns {string}
 */
export function sourceErrorMessage(code, vars = {}) {
  const fn = SOURCE_COPY[code];
  return fn ? fn(vars) : "We couldn't check this hiring page.";
}

/**
 * "2 min", "45 s", "1 h 5 min" for countdowns.
 * @param {number} s seconds
 * @returns {string}
 */
export function formatWait(s) {
  const n = Math.max(0, Math.ceil(Number(s) || 0));
  if (n < 60) return `${n}s`;
  const m = Math.ceil(n / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
