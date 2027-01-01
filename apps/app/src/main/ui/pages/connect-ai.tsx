import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  aiSignInSchema,
  type AiSignInRequest,
} from "@kataria-syntex/shared/ai-connections";
import { approveAiSignIn, readAiSignIn } from "@/lib/ai-connections-queries";
import { ApprovalFacts } from "@/ui/components/approval-facts";
import { ApprovalScreen } from "@/ui/components/approval-screen";
import { CodeInput, dashedCode } from "@/ui/components/code-input";
import { LoadingButton } from "@/ui/components/loading-button";
import { CONNECT_TEXT, CONNECT_TITLE } from "@/ui/components/public-skeletons";
import { Button } from "@/ui/components/ui/button";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import { notifyFormErrors } from "@/ui/lib/form-errors";

/**
 * Where an AI app sends a person to let it in (spec.md, AI connections). Open
 * without signing in: the one-time code from Settings is the permission.
 */
export function ConnectAiPage() {
  const { search } = useLocation();
  const request = useMemo(() => {
    const parsed = aiSignInSchema.safeParse(
      Object.fromEntries(new URLSearchParams(search)),
    );
    return parsed.success ? parsed.data : null;
  }, [search]);
  const [info, setInfo] = useState<AiSignInRequest | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [code, setCode] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!request) return;
    let current = true;
    setFailed(null);
    readAiSignIn(search)
      .then((value) => {
        if (current) setInfo(value);
      })
      .catch((error: unknown) => {
        if (current) setFailed(friendlyError(error));
      });
    return () => {
      current = false;
    };
  }, [request, search, attempt]);

  const ready = info !== null && code.length === 12;
  async function submit() {
    if (!request || !ready || busy) return;
    setBusy(true);
    try {
      const { redirect } = await approveAiSignIn(request, dashedCode(code));
      // The button keeps turning until the AI app's own page takes over.
      window.location.assign(redirect);
    } catch (error) {
      setInvalid(true);
      setBusy(false);
      notifyFormErrors(friendlyError(error));
    }
  }

  return (
    <ApprovalScreen
      theme={<ThemeSelect variant="icon" />}
      title={request ? CONNECT_TITLE : "Open this from your AI app"}
      text={
        request
          ? CONNECT_TEXT
          : "Add the address from Settings, AI connections, in your AI app and choose Connect there."
      }
    >
      {request && failed && (
        <LoadErrorNotice
          message={failed}
          busy={false}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      )}
      {request && !failed && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <ApprovalFacts
            facts={{
              App: info?.app,
              "Goes to": info?.local ? "This computer" : info?.site,
            }}
          />
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor="ai-code">Code</FieldLabel>
            <CodeInput
              id="ai-code"
              length={12}
              value={code}
              autoComplete="off"
              readOnly={busy}
              aria-invalid={invalid}
              onCode={(next) => {
                setCode(next);
                setInvalid(false);
              }}
            />
          </Field>
          <p className="auth-hint">
            Continue only if you started this in your own AI app just now.
          </p>
          <div className="auth-actions">
            <LoadingButton
              type="submit"
              size="lg"
              className="auth-primary-action"
              disabled={!ready}
              loading={busy}
            >
              Connect
            </LoadingButton>
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={!info || busy}
              onClick={() => {
                if (info) window.location.assign(info.cancel);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </ApprovalScreen>
  );
}
