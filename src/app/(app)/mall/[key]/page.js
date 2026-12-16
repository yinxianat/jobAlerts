import CardPage from "@/components/mall/CardPage.js";
import { SKILL_CARD_BY_KEY } from "#lib/catalog/skill-cards.js";

/** @param {{params:Promise<{key:string}>}} props */
export async function generateMetadata({ params }) {
  const { key } = await params;
  return { title: SKILL_CARD_BY_KEY[key]?.label ?? "Skill Mall" };
}

/** /mall/[key]: one Skill Mall card. */
export default async function Page({ params }) {
  const { key } = await params;
  return <CardPage cardKey={key} />;
}
