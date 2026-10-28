import { Link } from "react-router-dom";
import { FileQuestion } from "lucide-react";
import { BrandLockup } from "@/ui/components/brand";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Button } from "@/ui/components/ui/button";
import { ThemeSelect } from "@/ui/components/ui/theme-select";
import "@/ui/styles/signed-out.css";

export function NotFoundPage() {
  return (
    <main className="approval-page">
      <header className="public-page-header">
        <BrandLockup />
        <ThemeSelect variant="icon" />
      </header>
      <div className="auth-body">
        <Empty className="public-empty-state">
          <EmptyMedia variant="icon">
            <FileQuestion aria-hidden />
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle role="heading" aria-level={1} className="text-2xl">
              Page not found
            </EmptyTitle>
            <EmptyDescription>
              The page you are looking for does not exist.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              render={<Link to="/" />}
              nativeButton={false}
              size="lg"
              className="touch-44"
            >
              Go home
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    </main>
  );
}
