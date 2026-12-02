"use client";
/**
 * The profile fields (UX §14 /profile; UX §6 step 1 uses the `basic` subset).
 */
import ChipInput, { ToggleChips } from "@/components/ui/ChipInput.js";
import { TextField } from "@/components/ui/Field.js";
import { Toggle } from "@/components/ui/Field.js";
import { ROLE_FAMILIES, SENIORITIES, TITLE_SUGGESTIONS } from "#lib/client/status.js";

/**
 * @param {{form:any, setForm:(fn:any) => void, basic?:boolean, errors?:Object<string,string>}} props
 */
export default function ProfileFields({ form, setForm, basic = false, errors = {} }) {
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  return (
    <div className="space-y-6">
      <ChipInput label="Job titles" values={form.titles} onChange={set("titles")} suggestions={TITLE_SUGGESTIONS} max={10} maxLength={80} placeholder="Type a title and press Enter" error={errors.titles} />
      <ToggleChips label="Seniority" options={SENIORITIES} values={form.seniorities} onChange={set("seniorities")} />
      <ChipInput
        label="Locations"
        values={form.locations}
        onChange={set("locations")}
        max={20}
        maxLength={120}
        placeholder="City, State (for example Sacramento, CA)"
        helper="US cities or states. Leave empty if you only want remote roles."
        error={errors.locations}
      />
      <div className="space-y-3 rounded-md border border-border p-3">
        <Toggle label="Remote (US)" checked={form.remoteOk} onChange={set("remoteOk")} helper="Include fully remote roles in the US." />
        <Toggle label="On-site or hybrid" checked={form.onsiteOk} onChange={set("onsiteOk")} helper="Include roles that need an office near your locations." />
      </div>
      {basic ? null : (
        <>
          <ToggleChips
            label="Role families"
            options={ROLE_FAMILIES}
            values={form.roleFamilies}
            onChange={set("roleFamilies")}
            helper="We work these out from your titles. Change them if they're wrong."
          />
          <ChipInput label="Skills" values={form.skills} onChange={set("skills")} max={50} maxLength={40} placeholder="For example Java, Kafka, SQL" error={errors.skills} />
          <TextField
            label="Salary floor (optional)"
            inputMode="numeric"
            value={form.salaryMin}
            onChange={(e) => set("salaryMin")(e.target.value.replace(/[^0-9]/g, "").slice(0, 7))}
            helper="Only hides postings that publish a salary below this."
            placeholder="For example 150000"
            error={errors.salaryMin}
          />
          <ChipInput
            label="Exclude keywords"
            values={form.excludeKeywords}
            onChange={set("excludeKeywords")}
            max={50}
            maxLength={40}
            placeholder="For example Intern, Clearance"
            helper="Jobs with these words in the title are hidden."
            error={errors.excludeKeywords}
          />
        </>
      )}
    </div>
  );
}
