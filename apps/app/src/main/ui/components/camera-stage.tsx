import type { ReactNode } from "react";
import { CameraOff, RotateCw } from "lucide-react";
import type { useCameraStream } from "@/ui/hooks/use-camera-stream";
import {
  CameraAccessPanel,
  CameraSettingsButton,
  useRetryWhenCameraAllowed,
  type useCameraAccess,
} from "@/ui/components/android-permissions";
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
import { cn } from "@/ui/lib/cn";

const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];

/** The live picture with its aiming frame, and what stands there until the
 *  camera runs. `children` show over the picture once it does. */
export function CameraStage({
  camera,
  access,
  purpose,
  className,
  guideClassName,
  children,
}: {
  camera: Pick<
    ReturnType<typeof useCameraStream>,
    "videoRef" | "guideRef" | "state" | "retry"
  >;
  access: ReturnType<typeof useCameraAccess>;
  /** What the camera is for, finishing "The camera is used to …". */
  purpose: string;
  className?: string;
  guideClassName?: string;
  children?: ReactNode;
}) {
  const { state, retry } = camera;
  const blocked = state.status === "error" && state.kind === "blocked";
  useRetryWhenCameraAllowed(access, blocked, retry);

  return (
    <div
      className={cn("camera-scanner-stage", className)}
      data-camera-state={access.ready ? state.status : "permission"}
    >
      <video
        ref={camera.videoRef}
        playsInline
        muted
        autoPlay
        className="camera-scanner-video"
        aria-label="Live camera preview"
      />
      <div
        ref={camera.guideRef}
        className={cn("camera-scanner-guide", guideClassName)}
        aria-hidden="true"
      >
        {CORNERS.map((corner) => (
          <span
            key={corner}
            className="camera-scanner-corner"
            data-corner={corner}
          />
        ))}
      </div>
      {!access.ready ? (
        <CameraAccessPanel access={access} purpose={purpose} />
      ) : state.status === "starting" ? (
        <div className="camera-scanner-state" role="status">
          <Spinner className="size-6" />
          <h2>Starting camera…</h2>
          <p>Allow camera access when asked.</p>
        </div>
      ) : state.status === "error" ? (
        <div className="camera-scanner-state" role="alert">
          <CameraOff className="size-7" aria-hidden />
          <h2>{state.title}</h2>
          <p>{state.description}</p>
          {blocked && (
            <CameraSettingsButton access={access} onGranted={retry} />
          )}
          <Button variant="outline" size="lg" onClick={retry}>
            <RotateCw aria-hidden />
            Try camera again
          </Button>
        </div>
      ) : (
        children
      )}
    </div>
  );
}
