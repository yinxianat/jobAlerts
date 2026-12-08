"use client";
/**
 * One story in the list (SB-6): title, 2-line excerpt, tag chips, Draft/Ready, the month it
 * happened and a pin toggle. The whole card opens the editor; the pin button sits above that
 * link. Story text is React text only (SB-5). A question saved from the feed without an answer
 * shows "Not answered yet" (DQ-3).
 */
import Link from "next/link";
import { formatMonth } from "#lib/stories/export.js";
import { PinIcon, StoryStatusBadge, TagBadges } from "./StoryChips.js";

/**
 * @param {{story:object, onTogglePin:(story:object) => void, pinBusy?:boolean}} props
 */
export default function StoryCard({ story, onTogglePin, pinBusy = false }) {
  const href = `/stories/${encodeURIComponent(story.id)}`;
  return (
    <li className="relative rounded-md border border-border bg-surface p-4 shadow-1 transition-colors focus-within:border-accent/60 hover:border-accent/50" data-testid="story-card">
      <div className="flex items-start gap-2">
        <h3 className="min-w-0 flex-1 text-[17px] font-semibold leading-snug break-anywhere">
          <Link href={href} className="text-text no-underline after:absolute after:inset-0 after:content-['']">
            {story.title}
          </Link>
        </h3>
        <button
          type="button"
          aria-pressed={story.pinned}
          aria-label={story.pinned ? `Unpin "${story.title}"` : `Pin "${story.title}" to the top`}
          title={story.pinned ? "Unpin" : "Pin to the top"}
          disabled={pinBusy}
          onClick={() => onTogglePin(story)}
          className={`relative z-10 -mr-2 -mt-2 inline-flex h-11 w-11 flex-none items-center justify-center rounded-md hover:bg-surface-2 disabled:opacity-50 ${story.pinned ? "text-accent" : "text-muted"}`}
        >
          <PinIcon filled={story.pinned} />
        </button>
      </div>
      {story.excerpt ? (
        <p className="pre-line line-clamp-2 mt-1 text-[15px] text-muted break-anywhere">{story.excerpt}</p>
      ) : story.questionText ? (
        <p className="mt-1 text-[15px] italic text-muted" data-testid="not-answered">Not answered yet</p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <StoryStatusBadge status={story.status} />
        {story.happenedOn ? <span className="text-[13px] text-muted">{formatMonth(story.happenedOn)}</span> : null}
        <TagBadges tags={story.tags} />
      </div>
    </li>
  );
}
