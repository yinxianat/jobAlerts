/**
 * Error codes the Features routes can emit (besides SOURCE_ERRORS and Platform's codes).
 * `src/lib/errors/codes.js` (Platform) merges this with PLATFORM_CODES and SOURCE_ERRORS, and
 * the client-copy test iterates the merged registry (ENG-27). Names match the client copy in
 * `src/lib/client/errors.js` where Frontend already defined one. Pure, no imports.
 * Shape: `{[code]: {status, message}}`, where `message` is the server's default sentence.
 * Generic codes (not_found, invalid_input, rate_limited, too_many_active_work) are Platform's.
 */
export const FEATURE_CODES = Object.freeze({
  already_watching: { status: 409, message: "You're already watching this company." },
  watch_limit: { status: 409, message: "You're watching the most companies allowed (150). Remove one to add another." },
  probe_not_ready: { status: 409, message: "We're still checking that page. Try again in a moment." },
  probe_invalid: { status: 400, message: "That check result has expired. Check the page again." },
  probe_failed: { status: 422, message: "That page didn't pass the check. Fix the link and check it again." },
  feed_extra_used: { status: 429, message: "You've already asked for more questions today. New questions come tomorrow." },
  polish_daily_limit: { status: 429, message: "You've used today's 20 AI drafts. You can draft again tomorrow. Your stories and drafts are saved." },
  polish_round_limit: { status: 409, message: "This draft has had 6 rounds. Save it or discard it, then start again." },
  polish_unresolved: { status: 409, message: "Resolve each highlighted claim first: keep it or remove it." },
  ai_not_configured: { status: 503, message: "AI isn't set up on this server yet. The administrator needs to add the Anthropic API key." },
  ai_story_unavailable: { status: 403, message: "AI help isn't available on your account today. An administrator can turn it on." },
  answer_limit: { status: 409, message: "This story has 30 saved answers, the most allowed. Delete one you no longer need to add another." },
  coach_daily_limit: { status: 429, message: "You've used today's coach requests. You can continue tomorrow. Your answers are saved." },
  practice_daily_limit: { status: 429, message: "You've used today's English coach requests. You can keep practicing what you have, and ask again tomorrow." },
  rephrase_daily_limit: { status: 429, message: "You've used today's 30 AI rephrases. Your words are still here: you can edit and save them yourself, and rephrase again tomorrow." },
  cart_full: { status: 409, message: "Your cart has 8 cards, the most at once. Finish or remove one to add another." },
  sample_daily_limit: { status: 429, message: "You've made today's 20 sample answers. You can make more tomorrow. Your saved samples are still here." },
  avatars_daily_limit: { status: 429, message: "You've asked for sample stories 15 times today. You can ask for more tomorrow. Your saved people and stories are still here." },
  avatars_failed: { status: 502, message: "We couldn't make your sample stories. Try again." },
  avatars_person_gone: { status: 404, message: "That person isn't in your sample stories any more. Pick someone else." },
  avatars_story_gone: { status: 404, message: "That story isn't there any more. Pick another story." },
  prep_not_found: { status: 404, message: "We can't find that job prep. It may have been deleted." },
  prep_part_gone: { status: 404, message: "That candidate or question isn't there any more. Reload the page." },
  prep_daily_limit: { status: 429, message: "You've made 20 job prep requests today. You can make more tomorrow." },
  prep_full: { status: 409, message: "You have 20 job preps saved. Delete one to make another." },
  prep_failed: { status: 502, message: "We couldn't finish this job prep. Try again." },
  prep_stopped: { status: 409, message: "You stopped this job prep before it was ready. Make it again when you're ready." },
  talk_room_not_found: { status: 404, message: "We can't find that talk room. It may have been deleted." },
  talk_not_found: { status: 404, message: "We can't find that talk. It may be older than 30 days." },
  talk_rooms_full: { status: 409, message: "You have 5 talk rooms, the most allowed. Delete one to make another." },
  talk_daily_limit: { status: 429, message: "You've asked for 30 talk rounds today. You can read today's talks, and ask more tomorrow." },
  talk_busy: { status: 409, message: "They're still talking. Wait for this round to finish, then send your message." },
  talk_full: { status: 409, message: "You've sent 15 messages in this talk, the most for one day. Tomorrow's talk is a fresh start." },
  talk_failed: { status: 502, message: "We couldn't write this talk. Try again." },
  talk_stopped: { status: 409, message: "You stopped this talk before it started. Start it again when you're ready." },
  avatars_full: { status: 409, message: "You have the most sample people and stories allowed (12 people, 15 stories each). Make a new set to start over." },
  avatars_busy: { status: 409, message: "New sample stories are being written. Wait until they're ready, or cancel, then try again." },
  ai_track_unavailable: { status: 403, message: "AI engineering stories are for people with an AI role or goal. Add an AI goal or skill to see them." },
  practice_changed: { status: 409, message: "Your English version changed since you checked. Check again to save your score." },
  phrase_limit: { status: 409, message: "You have 500 saved phrases, the most allowed. Delete some you know well to add more." },
  story_limit: { status: 409, message: "You have 300 stories, the most allowed. Delete one you no longer need to add another." },
  generic_page_limit: { status: 409, message: "Accounts without AI can watch up to 5 general careers pages. Remove one, or ask the administrator to turn on AI for your account." },
  source_limit: { status: 409, message: "You're watching the most hiring pages allowed for one company (10). Remove one to add another." },
  source_belongs_to_other_company: { status: 409, message: "That hiring page belongs to another company in CareerPlans." },
  source_inactive: { status: 409, message: "This hiring page is no longer checked." },
  check_in_progress: { status: 409, message: "A check is already running. Its progress shows here." },
  no_sources: { status: 409, message: "You're not watching any hiring pages yet. Add a company first." },
  // Phase 2 (V1-7 placeholders; builders refine the copy)
  research_unavailable: { status: 403, message: "AI research isn't available on your account today. An administrator can turn it on." },
  facts_recheck_too_soon: { status: 429, message: "These facts were checked in the last 24 hours. Try again tomorrow." },
  relink_not_offered: { status: 409, message: "This hiring page is working, so there's no new link to look for." },
  research_incomplete: { status: 502, message: "The search didn't finish. Try again in a minute." },
  research_found_nothing: { status: 200, message: "We couldn't find a verified hiring page. Paste the link if you have it." },
});

/** @type {readonly string[]} */
export const FEATURE_CODE_LIST = Object.freeze(Object.keys(FEATURE_CODES));

/** A service-layer failure that a route turns into the standard error shape. */
export class FeatureError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code a FEATURE_CODES key or a Platform/Source code
   * @param {string} [message] defaults to the catalogue sentence
   * @param {object} [extra] merged into the response body (field, retryAfter, companyId…)
   */
  constructor(status, code, message, extra = {}) {
    super(message ?? FEATURE_CODES[code]?.message ?? code);
    this.name = "FeatureError";
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
