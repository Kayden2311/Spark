import { initialsOf } from "../community-card";
import { formatDate, formatRelative } from "../format";
import type { ContentAuthor, Moderation } from "../_lib/content-api";

interface BylineProps {
  author: ContentAuthor;
  createdAt: string;
  editedAt: string | null;
  moderation: Moderation;
}

export const HIDDEN_LABEL: Record<Exclude<Moderation, "visible">, string> = { hidden: "Hidden", hidden_by_staff: "Hidden by Spark" };

/** Initials avatar, author name, relative time, and the Edited and Hidden labels. */
export function Byline({ author, createdAt, editedAt, moderation }: BylineProps) {
  return (
    <div className="circleByline">
      <span aria-hidden="true" className="circleAvatar">
        {initialsOf(author.displayName) || "?"}
      </span>
      <span className="circleBylineText">
        <strong>{author.displayName}</strong>
        <time dateTime={createdAt} title={formatDate(createdAt) ?? undefined}>
          {formatRelative(createdAt) ?? ""}
        </time>
        {editedAt && <span className="circleBylineTag">Edited</span>}
        {moderation !== "visible" && <span className="circleBylineTag circleBylineHidden">{HIDDEN_LABEL[moderation]}</span>}
      </span>
    </div>
  );
}
