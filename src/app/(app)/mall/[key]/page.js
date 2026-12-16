import CardPage from "@/components/mall/CardPage.js";
import { SKILL_CARD_BY_KEY } from "#lib/catalog/skill-cards.js";

/** @param {{params:Promise<{key:string}>}} props */
export async function generateMetadata({ params }) {
  const { key } = await params;
  return { title: SKILL_CARD_BY_KEY[key]?.label ?? "Skill Mall" };
}

/** /mall/[key]: one Skill Mall card. `?q=` (from a sample story) preselects the question to answer. */
export default async function Page({ params, searchParams }) {
  const { key } = await params;
  const sp = (await searchParams) || {};
  const q = typeof sp.q === "string" ? sp.q.slice(0, 300) : null;
  return <CardPage cardKey={key} initialQuestion={q} />;
}
