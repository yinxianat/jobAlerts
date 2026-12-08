"use client";
/**
 * /companies/new (UX §9.2): two tabs, "Paste a link" and (phase 2) "Search by name".
 * The tab lives in ?tab=search so a link or reload keeps it.
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/ui/Misc.js";
import Tabs from "@/components/ui/Tabs.js";
import { useToast } from "@/components/ui/Toast.js";
import Icon from "@/components/ui/icons.js";
import AddByLink from "./AddByLink.js";
import SearchByName from "./SearchByName.js";

const TABS = [
  { id: "link", label: "Paste a link" },
  { id: "search", label: "Search by name" },
];

const SUBTITLE = {
  link: "Paste a link to the company's job listings. We'll check it and show what we found before adding it.",
  search: "Type the company's name. We'll look for its hiring pages and check them before you add it.",
};

/** @param {{initialTab?:"link"|"search"}} props */
export default function AddCompany({ initialTab = "link" }) {
  const router = useRouter();
  const { toast } = useToast();
  const [tab, setTab] = useState(initialTab === "search" ? "search" : "link");

  function go(t) {
    setTab(t);
    window.history.replaceState(window.history.state, "", `/companies/new${t === "search" ? "?tab=search" : ""}`);
  }

  function added(res) {
    const id = res?.company?.id;
    toast({ message: "Added. Its first check is running." });
    router.push(id ? `/companies/${encodeURIComponent(id)}` : "/companies");
  }

  return (
    <div className="max-w-[760px]">
      <Link href="/companies" className="inline-flex min-h-[44px] items-center gap-1">
        <Icon name="chevronLeft" size={18} /> Companies
      </Link>
      <PageHeader title="Add a company" subtitle={SUBTITLE[tab]} />
      <Tabs tabs={TABS} value={tab} onChange={go} ariaLabel="How to add a company" idPrefix="add" />
      <div role="tabpanel" id={`add-panel-${tab}`} aria-labelledby={`add-${tab}`} className="mt-4">
        {tab === "link" ? <AddByLink onDone={added} /> : <SearchByName onAdded={added} onPaste={() => go("link")} />}
      </div>
    </div>
  );
}
