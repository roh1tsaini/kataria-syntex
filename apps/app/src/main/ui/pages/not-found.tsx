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

export function NotFoundPage() {
  return (
    <main className="flex min-h-dvh w-full flex-col p-4 sm:p-5 xl:p-6">
      <header className="mx-auto flex w-full max-w-md items-center">
        <BrandLockup />
      </header>
      <div className="flex flex-1 items-center justify-center py-6">
        <Empty className="max-w-md">
          <EmptyMedia variant="icon">
            <FileQuestion className="size-5" aria-hidden />
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>Page not found</EmptyTitle>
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
