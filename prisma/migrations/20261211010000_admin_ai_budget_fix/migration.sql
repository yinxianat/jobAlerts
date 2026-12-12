-- Fix 2026-12-10: a self-registered account starts with an AI budget of $0 (Brief v1 change 32). When such an
-- account was promoted to admin (ADMIN_EMAILS at verification, or /admin), the $0 override stayed, so the
-- admin's own AI features said "AI help isn't available on your account today". Clear that starting override
-- so these admins use the admin default (AI_ADMIN_DAILY_BUDGET_CENTS). Budgets an admin set on purpose to a
-- value other than 0 are untouched. Data-only; no schema change.
UPDATE "User"
SET "aiDailyBudgetCents" = NULL
WHERE "role" = 'ADMIN' AND "selfRegistered" = true AND "aiDailyBudgetCents" = 0;
