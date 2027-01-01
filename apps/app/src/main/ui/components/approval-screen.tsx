import type { ReactNode, Ref } from "react";
import { Link } from "react-router-dom";
import { BrandLockup } from "@/ui/components/brand";
import { BackButton } from "@/ui/components/icon-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/ui/components/ui/card";
import "@/ui/styles/auth.css";

/** The page that asks one question before it lets something in, with its
 *  loading frame: a card on a PC, the page itself on a phone. */
export function ApprovalScreen({
  title,
  titleRef,
  text,
  theme,
  home = false,
  loading,
  children,
}: {
  title: string;
  titleRef?: Ref<HTMLHeadingElement>;
  text?: string;
  /** The appearance control, or its stand-in while the page loads. */
  theme: ReactNode;
  home?: boolean;
  /** Names the wait for a screen reader. */
  loading?: string;
  children?: ReactNode;
}) {
  return (
    <main
      className="approval-page"
      role={loading ? "status" : undefined}
      aria-label={loading}
    >
      <header className="public-page-header">
        <div className="flex min-w-0 items-center gap-2">
          {home && (
            <BackButton
              label="Go home"
              render={<Link to="/" />}
              nativeButton={false}
            />
          )}
          <BrandLockup />
        </div>
        {theme}
      </header>
      <div className="auth-body">
        <Card className="auth-card">
          <CardHeader>
            <CardTitle
              ref={titleRef}
              headingLevel="h1"
              tabIndex={-1}
              className="auth-title"
            >
              {title}
            </CardTitle>
            {text && <CardDescription>{text}</CardDescription>}
          </CardHeader>
          {children && <CardContent>{children}</CardContent>}
        </Card>
      </div>
    </main>
  );
}
