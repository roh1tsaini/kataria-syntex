import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { Bot } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  aiSignInSchema,
  type AiSignInRequest,
} from "@kataria-syntex/shared/ai-connections";
import { approveAiSignIn, readAiSignIn } from "@/lib/ai-connections-queries";
import { BrandLockup } from "@/ui/components/brand";
import { LeadTile } from "@/ui/components/lead-tile";
import { LoadingButton } from "@/ui/components/loading-button";
import { TextBar } from "@/ui/components/motion";
import { Button } from "@/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/ui/components/ui/card";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/auth.css";
import "@/ui/styles/ai-connections.css";

/** `abcdefgh` reads as `ABCD-EFGH-` while it is typed. */
const spaced = (value: string) =>
  value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12)
    .replace(/(.{4})(?=.)/g, "$1-");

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
        if (!current) return;
        const message = friendlyError(error);
        setFailed(message);
        notifyFormErrors(message);
      });
    return () => {
      current = false;
    };
  }, [request, search, attempt]);

  const ready = info !== null && code.length === 14;
  async function submit() {
    if (!request || !ready || busy) return;
    setBusy(true);
    try {
      const { redirect } = await approveAiSignIn(request, code);
      // The button keeps turning until the AI app's own page takes over.
      window.location.assign(redirect);
    } catch (error) {
      setInvalid(true);
      setBusy(false);
      notifyFormErrors(friendlyError(error));
    }
  }

  return (
    <main className="approval-page">
      <header className="public-page-header">
        <BrandLockup />
        <ThemeSelect variant="icon" />
      </header>
      <div className="auth-body">
        <div className="approval-frame approval-enter">
          <Card className="auth-card">
            <CardHeader>
              <LeadTile>
                <Bot aria-hidden />
              </LeadTile>
              <CardTitle
                role="heading"
                aria-level={1}
                className="auth-title mt-4"
              >
                {request ? "Connect an AI app?" : "Open this from your AI app"}
              </CardTitle>
              <CardDescription>
                {request
                  ? "It will be able to read, change and delete masters. Type the code from Settings, AI connections."
                  : "Add the address from Settings, AI connections, in your AI app and choose Connect there."}
              </CardDescription>
            </CardHeader>
            {request && (
              <CardContent>
                <form
                  className="flex flex-col gap-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submit();
                  }}
                >
                  <dl
                    aria-busy={info === null && !failed}
                    className="approval-details"
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-muted-foreground">App</dt>
                      <dd className="min-w-0 font-medium text-foreground wrap-anywhere">
                        {info ? info.app : <TextBar className="w-20" />}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-muted-foreground">Goes to</dt>
                      <dd className="min-w-0 font-medium text-foreground wrap-anywhere">
                        {info ? (
                          info.local ? (
                            "This computer"
                          ) : (
                            info.site
                          )
                        ) : (
                          <TextBar className="w-24" />
                        )}
                      </dd>
                    </div>
                  </dl>
                  {failed ? (
                    <Button
                      type="button"
                      size="lg"
                      variant="outline"
                      onClick={() => setAttempt((value) => value + 1)}
                    >
                      Try again
                    </Button>
                  ) : (
                    <>
                      <Field data-invalid={invalid}>
                        <FieldLabel htmlFor="ai-code">Code</FieldLabel>
                        <Input
                          id="ai-code"
                          value={code}
                          autoComplete="off"
                          autoCapitalize="characters"
                          autoCorrect="off"
                          spellCheck={false}
                          placeholder="ABCD-EFGH-JKLM"
                          className="tabular-nums"
                          disabled={busy}
                          aria-invalid={invalid}
                          onChange={(event) => {
                            setCode(spaced(event.target.value));
                            setInvalid(false);
                          }}
                        />
                      </Field>
                      <p className="ai-note">
                        Continue only if you started this in your own AI app
                        just now.
                      </p>
                      <div className="grid gap-(--space-2)">
                        <LoadingButton
                          type="submit"
                          size="lg"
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
                    </>
                  )}
                </form>
              </CardContent>
            )}
          </Card>
        </div>
      </div>
    </main>
  );
}
