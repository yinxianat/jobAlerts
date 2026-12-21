/**
 * Scheduler tick (plan §19.3, decision 11, Brief v1 changes 25 and 44), run by the worker
 * every 60 s. It computes local time in SCHEDULE_TIMEZONE itself (Railway cron is UTC-only and
 * can't follow DST) and calls Backend-Features' hooks:
 *   createDailyRun({localDate, tx}) once the local time reaches DAILY_RUN_LOCAL_TIME (06:00),
 *   enqueueMaintenance({localDate}) once it reaches MAINTENANCE_LOCAL_TIME (02:00).
 *   enqueueDailyTalks({localDate}) once a day at or after DAILY_RUN_LOCAL_TIME: the Skill Mall's daily talks
 *   (2026-12-21), one per recently opened room; idempotent (a room with that day's talk is skipped).
 * The hooks are idempotent by key (`daily:<localDate>`, dated maintenance keys), so a tick that
 * runs twice, or two workers during a deploy overlap, does nothing extra. Each tick also calls
 * `sweepRuns()`, which repairs and finishes runs whose checks died without recording (R2-5).
 * Before creating the daily run the tick looks the row up, so a run deleted by hand is
 * re-created on the next tick (QA note); maintenance keeps an in-memory mark because its hook
 * is idempotent for the whole day (ENG-R1-11).
 */
import prisma from "../db.js";
import { logger } from "../logger.js";
import { dailyRunLocalTime, isAtOrAfterLocalTime, localDate, scheduleTimezone } from "../time.js";
import { RUN_TX } from "../timeouts.js";
import * as scheduleHooks from "./handlers/schedule.js";

export const MAINTENANCE_LOCAL_TIME = "02:00";

/**
 * Create a scheduler with its own "already done today" memory.
 * @param {{hooks?:{createDailyRun?:Function, enqueueMaintenance?:Function}}} [options] hooks override (tests)
 * @returns {{tick:(now?:Date)=>Promise<{dailyRun:"created"|"exists"|"not_yet"|"skipped", maintenance:"enqueued"|"not_yet"|"skipped"}>}}
 */
export function createScheduler({ hooks } = {}) {
  const done = { maintenance: null, talks: null };

  async function tick(now = new Date()) {
    const tz = scheduleTimezone();
    const today = localDate(now, tz);
    const h = hooks ?? scheduleHooks; // static import (R2-24): a broken module fails worker start
    const out = { dailyRun: "not_yet", maintenance: "not_yet" };

    if (isAtOrAfterLocalTime(now, dailyRunLocalTime(), tz) && (await prisma.checkRun.findUnique({ where: { scheduleKey: `daily:${today}` }, select: { id: true } }))) {
      out.dailyRun = "exists";
    } else if (isAtOrAfterLocalTime(now, dailyRunLocalTime(), tz)) {
      if (typeof h.createDailyRun !== "function") out.dailyRun = "skipped";
      else {
        try {
          const result = await prisma.$transaction((tx) => h.createDailyRun({ localDate: today, tx }), RUN_TX);
          out.dailyRun = result?.created ? "created" : "exists";
          if (result?.created && typeof h.afterDailyRunCommitted === "function") {
            await h.afterDailyRunCommitted({ checkRunId: result.checkRunId }).catch((err) => logger.error("worker", "Daily run re-check failed", { localDate: today, detail: err?.message }));
          }
        } catch (err) {
          out.dailyRun = "skipped";
          logger.error("worker", "Daily run could not be created", { localDate: today, detail: err?.message });
        }
      }
    }

    if (typeof h.enqueueDailyTalks === "function") {
      if (done.talks === today) out.dailyTalks = "enqueued";
      else if (!isAtOrAfterLocalTime(now, dailyRunLocalTime(), tz)) out.dailyTalks = "not_yet";
      else {
        try {
          await h.enqueueDailyTalks({ localDate: today, now });
          done.talks = today;
          out.dailyTalks = "enqueued";
        } catch (err) {
          out.dailyTalks = "skipped";
          logger.error("worker", "Daily talks could not be enqueued", { localDate: today, detail: err?.message });
        }
      }
    }

    if (done.maintenance === today) out.maintenance = "enqueued";
    else if (isAtOrAfterLocalTime(now, MAINTENANCE_LOCAL_TIME, tz)) {
      if (typeof h.enqueueMaintenance !== "function") out.maintenance = "skipped";
      else {
        try {
          await h.enqueueMaintenance({ localDate: today });
          done.maintenance = today;
          out.maintenance = "enqueued";
        } catch (err) {
          out.maintenance = "skipped";
          logger.error("worker", "Maintenance could not be enqueued", { localDate: today, detail: err?.message });
        }
      }
    }
    if (typeof h.sweepRuns === "function") {
      out.sweep = await h.sweepRuns({ now }).catch((err) => {
        logger.error("worker", "Run sweep failed", { detail: err?.message });
        return null;
      });
    }
    return out;
  }

  return { tick };
}
