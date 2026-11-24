"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { Menu, X } from "lucide-react";
import { copy } from "@/content/copy";
import { site } from "@/content/site";
import { ButtonLink } from "@/components/ui/button";
import { NavLink } from "@/components/shell/nav-link";
import { navCta, navItems } from "@/components/shell/nav-items";

/**
 * Phone navigation in a native modal <dialog>: the rest of the page becomes
 * inert, Escape closes it and focus returns to the menu button. Tab is kept
 * inside the panel. Slide and fade live in globals.css (`.ks-menu`).
 */
export function PhoneMenu() {
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Close when the layout widens past the phone breakpoint.
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 768px)");
    const onChange = () => {
      if (wide.matches) dialogRef.current?.close();
    };
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, []);

  const close = () => dialogRef.current?.close();

  const trapTab = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== "Tab") return;
    const focusable = event.currentTarget.querySelectorAll<HTMLElement>(
      "a[href], button:not([disabled])",
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-controls="phone-menu"
        aria-label={copy.nav.menuOpen}
        onClick={() => dialogRef.current?.showModal()}
        className="-mr-2 inline-flex size-11 items-center justify-center rounded-control text-ink transition-colors duration-200 hover:bg-surface-sunken md:hidden"
      >
        <Menu aria-hidden="true" className="size-6" />
      </button>
      {/* Clicks on the backdrop land on the dialog element itself. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- backdrop click and Tab trap; Escape is handled natively */}
      <dialog
        ref={dialogRef}
        id="phone-menu"
        aria-label={copy.nav.menuTitle}
        onKeyDown={trapTab}
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
        className="ks-menu fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-[min(100%,24rem)] max-w-none bg-bg p-0 text-ink shadow-float"
      >
        <div className="flex h-full flex-col">
          <div className="flex h-header items-center justify-between border-b border-line px-4">
            <span className="font-display text-lg font-bold tracking-[-0.01em]">
              {copy.nav.menuTitle}
            </span>
            <button
              type="button"
              aria-label={copy.nav.menuClose}
              onClick={close}
              className="-mr-2 inline-flex size-11 items-center justify-center rounded-control transition-colors duration-200 hover:bg-surface-sunken"
            >
              <X aria-hidden="true" className="size-6" />
            </button>
          </div>
          <nav
            aria-label={copy.nav.label}
            className="flex-1 overflow-y-auto px-4 py-6"
          >
            <ul className="flex flex-col border-t border-line">
              {navItems.map((item) => (
                <li key={item.href}>
                  <NavLink
                    href={item.href}
                    onClick={close}
                    className="flex min-h-16 items-center justify-between border-b border-line font-display text-[2rem] leading-none font-bold tracking-[-0.04em] transition-colors duration-200 after:size-2.5 after:rounded-full after:bg-ink after:opacity-0 hover:text-accent aria-[current=page]:after:opacity-100"
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <div className="flex flex-col gap-3 border-t border-line p-4">
            <a
              href={`tel:${site.contact.phoneHref}`}
              className="inline-flex min-h-11 items-center justify-between text-ink-soft transition-colors duration-200 hover:text-ink"
            >
              <span>{copy.footer.callLabel}</span>
              <span className="font-medium text-ink tnum">
                {site.contact.phone}
              </span>
            </a>
            <ButtonLink
              href={navCta.href}
              onClick={close}
              size="lg"
              className="w-full"
            >
              {navCta.label}
            </ButtonLink>
          </div>
        </div>
      </dialog>
    </>
  );
}
