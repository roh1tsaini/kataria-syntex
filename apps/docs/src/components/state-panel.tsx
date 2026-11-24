import type { ReactNode } from "react";

/**
 * Landing, not available, connection error and the 404 share one layout: a
 * centred 440 column, no card and no icon; a 24 heading on wide and 20 on
 * phone. It sits a little above the middle
 * of the free space: at least 64 below the header on phone and up to 160 on
 * tall wide screens.
 */
export function StatePanel({
  heading,
  body,
  children,
}: {
  heading: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <section className="mx-auto w-full max-w-state px-gutter pt-[clamp(64px,16svh,160px)] pb-16 text-center">
      <h1 className="text-heading font-semibold">{heading}</h1>
      <p className="mt-2 text-body text-ink-soft">{body}</p>
      {children ? (
        <div className="mt-6 flex justify-center">{children}</div>
      ) : null}
    </section>
  );
}
