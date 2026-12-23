/**
 * Skill Mall "Job prep" (owner request 2026-12-18; prompt in ../ai/prompts/job-prep.js). The user pastes or speaks
 * a job description with company details; a background job writes what the job wants, the questions to expect,
 * and fictional successful candidates with their answers. The user can ask for new candidates (all, or one) or a
 * new answer. Owner-scoped: every read and write checks the prep belongs to the user.
 *
 * Writing takes a minute or two, so every ask is a work item (`mall.prep {userId, prepId}`) and the page polls.
 * The questions are saved as soon as they are written, so the page shows them while the candidates are written.
 * Candidates are written one per call, in parallel; one failing keeps the others.
 */
import prisma from "../db.js";
import { FeatureError } from "../catalog/error-codes.js";
import { runTextWhenFree } from "../ai/when-free.js";
import { cancel, enqueue, withUserWorkLock } from "../jobs/queue.js";
import { ensureInlineRunner } from "../jobs/inline-runner.js";
import { getWorkerStatus } from "../admin/diagnostics.js";
import { logger } from "../logger.js";
import { limitsApply } from "../auth/limit-policy.js";
import { secondsUntilLocalMidnight, startOfLocalDay } from "../time.js";
import { randomUUID } from "node:crypto";
import { JOB_PREP_COUNTS, JOB_PREP_INPUT, buildJobPrepPrompt, jobPrepAnswerSchema, jobPrepCandidateSchema, jobPrepQuestionsSchema } from "../ai/prompts/job-prep.js";
import { aiFailure, assertStoryAi } from "../stories/polish.js";
import { cleanText } from "../stories/validate.js";

/** AiCall feature, work type, asks per user per day (admins exempt) and saved preps per user. */
export const PREP_AI_FEATURE = "mall.prep";
export const PREP_WORK_TYPE = "mall.prep";
export const PREP_DAILY_LIMIT = 20;
export const PREP_MAX_SAVED = 20;
/** What one ask writes: everything, all candidates again, one candidate again, or one answer again. */
export const PREP_MODES = Object.freeze(["new", "candidates", "redo_candidate", "redo_answer"]);
const dedupeKey = (prepId) => `prep:${prepId}`;

const isId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v);
const newId = () => randomUUID().replaceAll("-", "").slice(0, 10);
const INITIALS = ["N", "O", "R", "I", "J", "K", "V", "W", "E", "H"];
// Per call (one candidate answers all 8 questions, so it gets the most room).
const TOKENS = { questions: 6_000, candidate: 12_000, answer: 3_000 };

/**
 * Body of POST /api/mall/prep: `{text}`, the job description and company details in one box.
 * @param {unknown} body
 */
export function validatePrepCreate(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const text = typeof b.text === "string" ? cleanText(b.text).trim() : "";
  if (text.length < JOB_PREP_INPUT.min) return { ok: false, field: "text", message: "Paste the whole job description: what the job is, what it needs, and the company. A few lines at least." };
  if (text.length > JOB_PREP_INPUT.max) return { ok: false, field: "text", message: `That's too long. Keep it under ${JOB_PREP_INPUT.max.toLocaleString("en-US")} characters: the job post and your notes.` };
  return { ok: true, value: { text } };
}

/**
 * Body of POST /api/mall/prep/[id]: `{mode, candidateId?, questionId?}`.
 * @param {unknown} body
 */
export function validatePrepAsk(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const mode = b.mode;
  if (!PREP_MODES.includes(mode)) return { ok: false, field: "mode", message: "Choose what to make again." };
  const needCandidate = mode === "redo_candidate" || mode === "redo_answer";
  if (needCandidate && !isId(b.candidateId)) return { ok: false, field: "candidateId", message: "Choose a candidate first." };
  if (mode === "redo_answer" && !isId(b.questionId)) return { ok: false, field: "questionId", message: "Choose a question first." };
  return { ok: true, value: { mode, candidateId: needCandidate ? b.candidateId : null, questionId: mode === "redo_answer" ? b.questionId : null } };
}

const asArray = (v) => (Array.isArray(v) ? v : []);

async function activeItem(prepId, db = prisma) {
  return db.workItem.findFirst({ where: { type: PREP_WORK_TYPE, dedupeKey: dedupeKey(prepId), status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true, status: true, createdAt: true } });
}

function prepView(row, status = row.status, item = null) {
  const generating = status === "generating";
  const job = row.job && typeof row.job === "object" ? row.job : null;
  return {
    id: row.id,
    title: row.title,
    company: row.company,
    jdText: row.jdText,
    status,
    job: generating && job ? { mode: job.mode ?? "new", candidateId: job.candidateId ?? null, questionId: job.questionId ?? null } : null,
    phase: generating && item ? (item.status === "RUNNING" ? "running" : "queued") : null,
    waitedMs: generating && item ? Math.max(0, Date.now() - new Date(item.createdAt).getTime()) : null,
    errorCode: status === "failed" ? row.errorCode ?? "prep_failed" : null,
    // What failed, so the page can offer "Try again" for it.
    failed: status === "failed" ? { mode: job?.mode ?? "new", candidateId: job?.candidateId ?? null, questionId: job?.questionId ?? null } : null,
    analysis: row.analysis ?? null,
    questions: asArray(row.questions),
    candidates: asArray(row.candidates),
    createdAt: row.createdAt,
  };
}

async function ownPrep(user, id, db = prisma) {
  const row = isId(id) ? await db.jobPrep.findFirst({ where: { id, userId: user.id } }) : null;
  if (!row) throw new FeatureError(404, "prep_not_found");
  return row;
}

/** GET /api/mall/prep → {preps:[{id, title, company, status, createdAt, questions, candidates}], max} (newest first). */
export async function listPreps(user) {
  const rows = await prisma.jobPrep.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: PREP_MAX_SAVED, select: { id: true, title: true, company: true, status: true, errorCode: true, questions: true, candidates: true, createdAt: true } });
  const working = rows.filter((r) => r.status === "generating").map((r) => dedupeKey(r.id));
  const live = working.length ? new Set((await prisma.workItem.findMany({ where: { type: PREP_WORK_TYPE, dedupeKey: { in: working }, status: { in: ["QUEUED", "RUNNING"] } }, select: { dedupeKey: true } })).map((w) => w.dedupeKey)) : new Set();
  return {
    preps: rows.map((r) => ({
      id: r.id, title: r.title, company: r.company, createdAt: r.createdAt,
      status: r.status === "generating" && !live.has(dedupeKey(r.id)) ? "failed" : r.status,
      questions: asArray(r.questions).length, candidates: asArray(r.candidates).length,
    })),
    max: PREP_MAX_SAVED,
  };
}

/**
 * GET /api/mall/prep/[id] → {prep, worker?}. A "generating" prep whose work item is gone (worker crash or timeout)
 * reads as failed. Admins waiting on a queued job see the worker's state.
 */
export async function getPrep(user, id) {
  const row = await ownPrep(user, id);
  let status = row.status;
  const item = status === "generating" ? await activeItem(row.id) : null;
  if (status === "generating" && !item) status = "failed";
  const out = { prep: prepView(row, status, item) };
  if (user.role === "ADMIN" && item?.status === "QUEUED") {
    const w = await getWorkerStatus().catch(() => ({ state: "unknown", ageMs: null }));
    out.worker = { state: w.state, ageMs: w.ageMs };
  }
  return out;
}

/**
 * Asks made today, counted per work item (one ask makes up to 4 AI calls); one cancelled before it started
 * doesn't count.
 */
export async function prepAsksToday(userId) {
  return prisma.workItem.count({ where: { type: PREP_WORK_TYPE, requestedById: userId, createdAt: { gte: startOfLocalDay() }, NOT: { status: "CANCELLED", attempts: 0 } } });
}

async function checkDailyLimit(user) {
  if (limitsApply(user) && (await prepAsksToday(user.id)) >= PREP_DAILY_LIMIT) {
    throw new FeatureError(429, "prep_daily_limit", undefined, { retryAfter: secondsUntilLocalMidnight() });
  }
}

/**
 * POST /api/mall/prep {text} → 202 {prep}: saves the details and starts writing.
 * @throws {FeatureError} story AI errors; 429 prep_daily_limit; 409 prep_full; WorkError too_many_active_work
 */
export async function startPrep(user, { text }) {
  assertStoryAi(user);
  await checkDailyLimit(user);
  const row = await withUserWorkLock(user.id, async (tx) => {
    if ((await tx.jobPrep.count({ where: { userId: user.id } })) >= PREP_MAX_SAVED) throw new FeatureError(409, "prep_full");
    const saved = await tx.jobPrep.create({ data: { userId: user.id, jdText: text, title: titleFrom(text), status: "generating", job: { mode: "new" } } });
    await enqueue(PREP_WORK_TYPE, { userId: user.id, prepId: saved.id }, { tx, requestedById: user.id, dedupeKey: dedupeKey(saved.id) });
    return saved;
  });
  return { prep: prepView(row, row.status, await activeItem(row.id)) };
}

/** A first title from the details until the AI names the role: the first line, shortened. */
function titleFrom(text) {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.length > 80 ? `${line.slice(0, 77).trimEnd()}…` : line || "New job prep";
}

/**
 * POST /api/mall/prep/[id] {mode, candidateId?, questionId?} → 202 {prep}. With no questions yet, every ask
 * makes everything. An ask while one is on its way returns that one.
 * @throws {FeatureError} 404 prep_not_found / prep_part_gone; 429 prep_daily_limit
 */
export async function askPrep(user, id, { mode, candidateId = null, questionId = null }) {
  assertStoryAi(user);
  await checkDailyLimit(user);
  const row = await withUserWorkLock(user.id, async (tx) => {
    const prep = await ownPrep(user, id, tx);
    if (prep.status === "generating" && (await activeItem(prep.id, tx))) return prep;
    const questions = asArray(prep.questions);
    const candidates = asArray(prep.candidates);
    const ask = questions.length ? mode : "new";
    if (ask === "redo_candidate" || ask === "redo_answer") {
      const c = candidates.find((x) => x.id === candidateId);
      if (!c || (ask === "redo_answer" && !questions.some((q) => q.id === questionId))) throw new FeatureError(404, "prep_part_gone");
    }
    const job = { mode: ask, ...(ask === "redo_candidate" || ask === "redo_answer" ? { candidateId } : {}), ...(ask === "redo_answer" ? { questionId } : {}) };
    const saved = await tx.jobPrep.update({ where: { id: prep.id }, data: { status: "generating", errorCode: null, job } });
    await enqueue(PREP_WORK_TYPE, { userId: user.id, prepId: prep.id }, { tx, requestedById: user.id, dedupeKey: dedupeKey(prep.id) });
    return saved;
  });
  return { prep: prepView(row, row.status, await activeItem(row.id)) };
}

/**
 * DELETE /api/mall/prep/[id]?job=1 → {prep}: stops the job in the works and keeps what's saved. A prep stopped
 * before it had any questions is marked failed (prep_stopped) so the page offers to make it again.
 */
export async function cancelPrepJob(user, id) {
  const item = await withUserWorkLock(user.id, async (tx) => {
    const prep = await ownPrep(user, id, tx);
    const it = await activeItem(prep.id, tx);
    const empty = !asArray(prep.questions).length;
    await tx.jobPrep.updateMany({ where: { id: prep.id, status: "generating" }, data: empty ? { status: "failed", errorCode: "prep_stopped", job: { mode: "new" } } : { status: "ready", errorCode: null, job: null } });
    return it;
  });
  if (item) await cancel(item.id, user.id);
  return getPrep(user, id);
}

/** DELETE /api/mall/prep/[id] → {deleted:true}: removes the prep and stops its job. */
export async function deletePrep(user, id) {
  const item = await withUserWorkLock(user.id, async (tx) => {
    const prep = await ownPrep(user, id, tx);
    const it = await activeItem(prep.id, tx);
    await tx.jobPrep.delete({ where: { id: prep.id } });
    return it;
  });
  if (item) await cancel(item.id, user.id);
  return { deleted: true };
}

const PREP_FAILURE_CODES = new Set(["ai_busy", "ai_budget_reached", "ai_refused", "invalid_output", "ai_unavailable", "ai_story_unavailable", "ai_not_configured", "prep_part_gone"]);
/** A worker failure as a code the page has words for: AI codes as they are, anything else prep_failed. */
export function prepFailureCode(err) {
  const mapped = aiFailure(err);
  const code = typeof mapped?.code === "string" ? mapped.code : null;
  return code && PREP_FAILURE_CODES.has(code) ? code : "prep_failed";
}

/** A written candidate with ids, its answers tied to the question ids (q is 1-based; unknown numbers dropped). */
function toCandidate(c, questions) {
  const answers = c.answers.flatMap((a) => (questions[a.q - 1] ? [{ questionId: questions[a.q - 1].id, text: a.text, why: a.why, phrases: a.phrases }] : []));
  if (!answers.length) return null;
  const { answers: _drop, ...rest } = c;
  void _drop;
  return { ...rest, id: newId(), answers };
}

/**
 * The worker's half (`mall.prep {userId, prepId}`): does the saved ask and marks the prep ready, or failed with
 * the error's code. Never throws for an AI failure (one attempt only: a retry would charge twice).
 * @param {{userId:string, prepId:string}} payload
 * @param {{signal?:AbortSignal, deadlineAt?:number}} [ctx]
 */
export async function runPrepGeneration({ userId, prepId }, { signal, deadlineAt } = {}) {
  const row = await prisma.jobPrep.findFirst({ where: { id: prepId, userId } });
  if (row?.status !== "generating") return { status: row?.status ?? null, added: 0 };
  const job = row.job && typeof row.job === "object" ? row.job : {};
  const mode = PREP_MODES.includes(job.mode) ? job.mode : "new";
  let questions = asArray(row.questions);
  let candidates = asArray(row.candidates);
  let analysis = row.analysis;
  let extra = {};
  let added = 0;
  let errorCode = null;
  const until = Number.isFinite(deadlineAt) ? deadlineAt : Date.now() + 290_000;
  // Up to 3 calls at once for this job (one per candidate); waits its turn when the user's other AI work is busy.
  const call = (prompt, maxTokens, outputSchema) =>
    runTextWhenFree({ tier: "strong", feature: PREP_AI_FEATURE, userId, subjectId: prepId, ...buildJobPrepPrompt({ jdText: row.jdText, ...prompt }), maxTokens, effort: "medium", outputSchema, inFlightLimit: 3, deadlineAt: until, signal });
  const writeCandidates = async (slots, existing) => {
    const settled = await Promise.allSettled(slots.map((slot) => call({ task: "candidate", analysis, questions, slot, total: slots.length, existing }, TOKENS.candidate, jobPrepCandidateSchema)));
    const made = settled.map((r) => (r.status === "fulfilled" ? toCandidate(r.value.json.candidate, questions) : null));
    const failures = settled.filter((r) => r.status === "rejected").map((r) => r.reason);
    if (!made.some(Boolean)) throw failures[0] ?? new FeatureError(502, "prep_failed");
    if (made.some((m) => !m)) logger.warn("mall", "Some job prep candidates failed", { failed: made.filter((m) => !m).length, code: failures[0] ? prepFailureCode(failures[0]) : "no_answers", mode });
    return made;
  };
  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return { status: null, added: 0 };
    assertStoryAi(user);
    if (mode === "new" || !questions.length) {
      const res = await call({ task: "questions" }, TOKENS.questions, jobPrepQuestionsSchema);
      analysis = res.json.analysis;
      questions = res.json.questions.map((q) => ({ ...q, id: newId() }));
      candidates = [];
      extra = { title: [analysis.role, analysis.company].filter(Boolean).join(" · ").slice(0, 120) || row.title, company: analysis.company };
      // Show the questions now; the candidates follow.
      await prisma.jobPrep.updateMany({ where: { id: prepId, status: "generating" }, data: { analysis, questions, candidates, ...extra } });
    }
    if (mode === "new" || mode === "candidates" || !candidates.length) {
      const initials = INITIALS.filter((c) => !candidates.some((p) => p.name?.[0] === c)).slice(0, JOB_PREP_COUNTS.candidates);
      const made = await writeCandidates(initials.map((initial, index) => ({ index, initial })), candidates.map((c) => ({ name: c.name, role: c.role })));
      candidates = made.filter(Boolean);
      added = candidates.length;
    } else if (mode === "redo_candidate") {
      const at = candidates.findIndex((c) => c.id === job.candidateId);
      if (at < 0) throw new FeatureError(404, "prep_part_gone");
      const initial = INITIALS.find((c) => !candidates.some((p) => p.name?.[0] === c)) ?? "N";
      const [fresh] = await writeCandidates([{ index: at % JOB_PREP_COUNTS.candidates, initial }], candidates.map((c) => ({ name: c.name, role: c.role })));
      candidates = candidates.map((c, i) => (i === at ? fresh : c));
      added = 1;
    } else if (mode === "redo_answer") {
      const candidate = candidates.find((c) => c.id === job.candidateId);
      const question = questions.find((q) => q.id === job.questionId);
      if (!candidate || !question) throw new FeatureError(404, "prep_part_gone");
      const oldAnswer = candidate.answers.find((a) => a.questionId === question.id) ?? null;
      const res = await call({ task: "answer", analysis, candidate, question, oldAnswer }, TOKENS.answer, jobPrepAnswerSchema);
      const answer = { questionId: question.id, ...res.json.answer };
      const answers = oldAnswer ? candidate.answers.map((a) => (a.questionId === question.id ? answer : a)) : [...candidate.answers, answer];
      candidates = candidates.map((c) => (c.id === candidate.id ? { ...c, answers } : c));
      added = 1;
    }
  } catch (err) {
    errorCode = prepFailureCode(err);
    // Fixed message; kind and code only (no job text or output).
    logger.warn("mall", "Job prep failed", { kind: err?.kind ?? err?.name, code: errorCode, mode });
  }
  const data = errorCode
    ? // The questions may be saved already: then trying again only writes the candidates.
      { status: "failed", errorCode, job: { ...job, mode: mode === "new" && questions.length ? "candidates" : mode, failed: true } }
    : { status: "ready", errorCode: null, job: null, analysis, questions, candidates, ...extra };
  await prisma.jobPrep.updateMany({ where: { id: prepId, status: "generating" }, data });
  return { status: data.status, mode, added };
}

ensureInlineRunner();
