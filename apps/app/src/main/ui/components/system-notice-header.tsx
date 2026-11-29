import type { ReactNode, Ref } from "react";

import { LeadTile } from "@/ui/components/lead-tile";
import { cn } from "@/ui/lib/cn";
import {
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";

/**
 * The one header shape for the app's blocking system notices: a quiet lead
 * tile, the notice's title and one plain sentence. Connection lost, Update
 * required and the Android permission prompt use it, so no notice grows a
 * header of its own (design.md Section 3.0).
 */
export function SystemNoticeHeader({
  icon,
  title,
  description,
  action,
  titleRef,
  className,
}: {
  /** The notice's own mark, drawn inside the shared lead tile. */
  icon: ReactNode;
  title: ReactNode;
  description: ReactNode;
  /** An optional corner control on the header row, such as Close. */
  action?: ReactNode;
  /** Makes the title the focus target of a notice that opens on its heading. */
  titleRef?: Ref<HTMLHeadingElement>;
  className?: string;
}) {
  return (
    <div className={cn("system-notice-header", className)}>
      <LeadTile className="system-notice-tile">{icon}</LeadTile>
      <DialogHeader className="min-w-0 flex-1">
        <DialogTitle ref={titleRef} tabIndex={titleRef ? -1 : undefined}>
          {title}
        </DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {action}
    </div>
  );
}
