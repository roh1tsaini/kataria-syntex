import { Download, RefreshCw } from "lucide-react";
import { updateAction } from "@/lib/platform";
import { useUpdates } from "@/store/updates";
import { useInstallUpdate } from "@/ui/hooks/use-install-update";
import { useTooltip } from "./ui/tooltip";
import "./update-button.css";

const LABEL = {
  reload: "Reload to update",
  restart: "Restart to update",
  download: "Download update",
} as const;

/**
 * The update in the wide sidebar, as one row: how far the download is, then the
 * tap that finishes it. Nothing shows while the app is current. Android updates
 * its screens by itself, so it never shows there.
 */
export function UpdateButton({
  collapsed,
}: {
  /** The closed icon rail, where the row is one icon with a tooltip. */
  collapsed: boolean;
}) {
  const status = useUpdates((state) => state.status);
  const version = useUpdates((state) => state.latestVersion);
  const progress = useUpdates((state) => state.progress);
  const action = updateAction();
  const { install, dialog } = useInstallUpdate(
    action === "reload" ? "Reload" : "Restart",
  );
  const busy = status === "downloading" || status === "installing";
  const percent =
    status === "downloading" && progress && progress.totalBytes
      ? ` ${Math.round(Math.max(0, Math.min(100, progress.percent)))}%`
      : "";
  const label =
    busy || action === "install" ? `Updating${percent}` : LABEL[action];
  const tooltip = useTooltip(collapsed ? label : undefined, {
    placement: "right",
  });
  if (action === "install" || !version || !(busy || status === "ready"))
    return null;
  const Icon = busy ? Download : RefreshCw;
  return (
    <>
      <button
        type="button"
        className="update-button"
        data-collapsed={collapsed || undefined}
        {...tooltip}
        aria-label={label}
        aria-disabled={busy || undefined}
        onClick={busy ? undefined : () => void install()}
      >
        <Icon aria-hidden />
        {!collapsed && <span>{label}</span>}
      </button>
      {dialog}
    </>
  );
}
