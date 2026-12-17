import { useEffect, useRef, useState } from "react";
import { hapticSuccess, hapticWarning } from "@/lib/platform";
import { createQrDecoder, loginCode, type QrDecoder } from "@/lib/qr-decoder";
import { useCameraStream } from "@/ui/hooks/use-camera-stream";

// 65 ms keeps scanning responsive while the awaited frame below stops frames
// from piling up when one decode runs long.
const SCAN_INTERVAL_MS = 65;

/** QR login scanning on top of the shared camera stream. */
export function useCameraScanner(
  onCode: (code: string) => void,
  active: boolean,
) {
  const [unrecognized, setUnrecognized] = useState(false);
  const unrecognizedRef = useRef(false);
  const decoderRef = useRef<QrDecoder | undefined>(undefined);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    if (!active) return;
    unrecognizedRef.current = false;
    setUnrecognized(false);
    // Detection and the fallback worker start now, in parallel with the
    // camera permission prompt, so the first frame is never wasted.
    const decoder = createQrDecoder();
    decoderRef.current = decoder;
    decoder.preload();
    return () => {
      decoderRef.current?.dispose();
      decoderRef.current = undefined;
    };
  }, [active]);

  const camera = useCameraStream({
    active,
    alternative: "enter the login code",
    intervalMs: SCAN_INTERVAL_MS,
    async onFrame(video, region, signal) {
      const decoder = decoderRef.current;
      if (!decoder) return;
      const values = await decoder.decode(video, region, signal);
      if (signal.aborted) return;
      const id = loginCode(values);
      if (id) {
        hapticSuccess();
        onCodeRef.current(id);
        return "stop";
      }
      // Only a frame with a readable QR that is not a login code is a miss.
      if (values.length > 0) {
        if (!unrecognizedRef.current) {
          unrecognizedRef.current = true;
          hapticWarning();
        }
        setUnrecognized(true);
      }
    },
  });

  // A dead decoder never revives inside its session (`decode` throws), so
  // retrying the camera also starts a fresh decoder; the thrown failure
  // itself lands in the stream's error state with its alternative copy.
  const retry = () => {
    decoderRef.current?.dispose();
    decoderRef.current = undefined;
    if (active) {
      const decoder = createQrDecoder();
      decoderRef.current = decoder;
      decoder.preload();
    }
    camera.retry();
  };

  return {
    videoRef: camera.videoRef,
    guideRef: camera.guideRef,
    state: camera.state,
    unrecognized,
    retry,
  };
}
