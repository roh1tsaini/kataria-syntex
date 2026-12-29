import { useNavigate } from "react-router-dom";
import { Download, RefreshCw } from "lucide-react";
import { formatUpdateProgress } from "@kataria-syntex/shared/format";
import { updateAction } from "@/lib/platform";
import { useUpdates } from "@/store/updates";
import {
  useInstallUpdate,
  useUnsavedWork,
} from "@/ui/hooks/use-install-update";
import { LoadingButton } from "./loading-button";
import { Progress } from "./ui/progress";
import { useTooltip } from "./ui/tooltip";
import "./update-card.css";

const COPY = {
  reload: { title: "New version available", cta: "Reload" },
  restart: { title: "Update ready", cta: "Restart to update" },
  download: { title: "New version available", cta: "Download" },
  install: { title: "App update available", cta: "Update app" },
} as const;

/**
 * The update in the menu: how far the download is, then the one button that
 * finishes it. Nothing shows while the app is current, and a failed check stays
 * in Settings, because no work depends on it.
 */
export function UpdateCard({
  collapsed = false,
  onNavigate,
}: {
  /** The wide icon rail, where the card is one icon with a tooltip. */
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const status = useUpdates((state) => state.status);
  const version = useUpdates((state) => state.latestVersion);
  const progress = useUpdates((state) => state.progress);
  const androidKind = useUpdates((state) => state.androidKind);
  const unsaved = useUnsavedWork();
  const navigate = useNavigate();
  const action = androidKind === "web" ? "restart" : updateAction();
  const { install, dialog } = useInstallUpdate(
    action === "reload" ? "Reload" : "Restart",
  );
  const copy = COPY[action];
  const downloading = status === "downloading";
  const installing = status === "installing";
  const percent = Math.max(0, Math.min(100, progress?.percent ?? 0));
  const known = (progress?.totalBytes ?? 0) > 0;
  const label = downloading
    ? known
      ? `Downloading update, ${Math.round(percent)}%`
      : "Downloading update"
    : installing
      ? "Installing update"
      : `${copy.cta}${version ? `, version ${version}` : ""}`;
  const tooltip = useTooltip(collapsed ? label : undefined, {
    placement: "right",
  });
  if (!version || !(downloading || installing || status === "ready"))
    return null;

  function run() {
    // An APK may first need Android's permission, which Settings explains.
    if (action === "install") {
      onNavigate?.();
      void navigate("/settings?section=updates");
      return;
    }
    void install();
  }

  if (collapsed)
    return (
      <>
        <button
          type="button"
          className="update-rail"
          {...tooltip}
          aria-label={label}
          aria-disabled={downloading || installing || undefined}
          onClick={downloading || installing ? undefined : run}
        >
          {downloading && (
            <svg className="update-rail-ring" viewBox="0 0 32 32" aria-hidden>
              <circle cx="16" cy="16" r="14.5" pathLength="100" />
              <circle
                cx="16"
                cy="16"
                r="14.5"
                pathLength="100"
                strokeDasharray={`${known ? percent : 25} 100`}
              />
            </svg>
          )}
          {downloading ? <Download aria-hidden /> : <RefreshCw aria-hidden />}
        </button>
        {dialog}
      </>
    );

  // The desktop app finishes by itself, and says what it is waiting for.
  const note =
    action !== "restart" || installing || androidKind !== null
      ? null
      : unsaved
        ? "Waits for your unsaved form"
        : "Installs while you are away";
  return (
    <section className="update-card" aria-label="App update">
      <div className="update-card-head">
        <span className="update-card-icon">
          {downloading ? <Download aria-hidden /> : <RefreshCw aria-hidden />}
        </span>
        <div className="update-card-text">
          <p className="update-card-title" role="status">
            {downloading ? "Downloading update" : copy.title}
          </p>
          <p className="update-card-meta">
            {downloading && known && progress
              ? formatUpdateProgress({ ...progress, percent })
              : `Version ${version}`}
          </p>
        </div>
      </div>
      {downloading ? (
        <Progress
          className="update-card-progress"
          aria-label="Update download"
          value={known ? percent : null}
        />
      ) : (
        <>
          <LoadingButton
            size="sm"
            className="update-card-action"
            loading={installing}
            onClick={run}
          >
            {copy.cta}
          </LoadingButton>
          {note && <p className="update-card-note">{note}</p>}
        </>
      )}
      {dialog}
    </section>
  );
}
