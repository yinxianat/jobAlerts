"use client";
/** /companies/new (UX §9.2): "Paste a link" only in phase 1 (search by name is phase 2). */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/ui/Misc.js";
import { useToast } from "@/components/ui/Toast.js";
import Icon from "@/components/ui/icons.js";
import AddByLink from "./AddByLink.js";

export default function AddCompany() {
  const router = useRouter();
  const { toast } = useToast();
  return (
    <div className="max-w-[760px]">
      <Link href="/companies" className="inline-flex min-h-[44px] items-center gap-1">
        <Icon name="chevronLeft" size={18} /> Companies
      </Link>
      <PageHeader title="Add a company" subtitle="Paste a link to the company's job listings. We'll check it and show what we found before adding it." />
      <AddByLink
        onDone={(res) => {
          const id = res?.company?.id;
          toast({ message: "Added. Its first check is running." });
          router.push(id ? `/companies/${encodeURIComponent(id)}` : "/companies");
        }}
      />
    </div>
  );
}
