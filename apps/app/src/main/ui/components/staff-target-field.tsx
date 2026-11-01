import { useEffect, useRef } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api, friendlyError, useAuth } from "@kataria-syntex/app-core";
import type { QrLoginInfo, StaffAccount } from "@kataria-syntex/shared";
import { Button } from "@/ui/components/ui/button";

type Props = {
  info: QrLoginInfo;
  selected: StaffAccount | null;
  onSelect: (person: StaffAccount | null) => void;
  method: "qr" | "otp";
  onMethodChange: (method: "qr" | "otp") => void;
  disabled: boolean;
};

export function StaffTargetField({
  info,
  selected,
  onSelect,
  method,
  onMethodChange,
  disabled,
}: Props) {
  const user = useAuth((s) => s.user);
  const owner = user?.role === "super_admin";
  const staff = useInfiniteQuery({
    queryKey: ["approval-staff", user?.id, user?.permissionVersion],
    enabled: owner && info.purpose === "staff" && info.status === "pending",
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<{ staff: StaffAccount[]; nextCursor: string | null }>(
        `/auth/staff${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = endRef.current;
    if (
      !node ||
      !staff.hasNextPage ||
      staff.isFetchingNextPage ||
      staff.isFetchNextPageError
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting))
          void staff.fetchNextPage();
      },
      { root: node.parentElement },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [
    staff.hasNextPage,
    staff.isFetchingNextPage,
    staff.isFetchNextPageError,
    staff.fetchNextPage,
  ]);
  if (!owner) return null;
  if (info.purpose === "owner")
    return (
      <div>
        <p>
          Signs in as: <strong>{user.name}</strong>
        </p>
        {!info.ownerProofReady && (
          <p role="status">
            Complete owner verification on the other device first.
          </p>
        )}
      </div>
    );
  if (info.purpose !== "staff")
    return (
      <p role="alert">
        This request has no valid account type. Ask for a new code.
      </p>
    );
  const options = (
    staff.data?.pages.flatMap((page) => page.staff) ?? []
  ).filter(
    (person) =>
      person.status === "active" &&
      (person.role === "admin" || person.role === "packer") &&
      (!info.identifier || person.phone === info.identifier),
  );
  return (
    <div className="flex flex-col gap-3">
      {info.requestedName && <p>Requested name: {info.requestedName}</p>}
      {info.identifier && <p>Requested phone: {info.identifier}</p>}
      <fieldset disabled={disabled} className="flex flex-col gap-2">
        <legend className="font-medium">Choose the staff account</legend>
        <div
          className="max-h-60 overflow-y-auto rounded-md border p-2"
          tabIndex={0}
          aria-label="Staff accounts"
        >
          {options.map((person) => (
            <label
              key={person.id}
              className="flex min-h-11 items-center gap-3 p-2"
            >
              <input
                type="radio"
                name="approval-target"
                checked={selected?.id === person.id}
                onChange={() => onSelect(person)}
              />
              <span className="min-w-0 break-words">
                {person.name} · {person.phone ?? "No phone"} ·{" "}
                {person.role === "admin" ? "Admin" : "Packer"}
              </span>
            </label>
          ))}
          <div ref={endRef} />
          {staff.isFetching && <p role="status">Loading staff…</p>}
          {!staff.isFetching &&
            !staff.hasNextPage &&
            !staff.isError &&
            options.length === 0 && (
              <p>
                No matching active staff account. Add the staff member in
                Security settings, then reload.
              </p>
            )}
        </div>
      </fieldset>
      {staff.isError && (
        <div role="alert">
          <p>{friendlyError(staff.error)}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (staff.isFetchNextPageError) void staff.fetchNextPage();
              else void staff.refetch();
            }}
          >
            Try again
          </Button>
        </div>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={disabled || staff.isFetching}
        onClick={() => {
          onSelect(null);
          void staff.refetch();
        }}
      >
        Reload staff
      </Button>
      {selected && (
        <p>
          Signs in as: <strong>{selected.name}</strong> · {selected.phone}
        </p>
      )}
      <fieldset disabled={disabled} className="flex flex-col gap-2">
        <legend className="font-medium">
          How will staff finish signing in?
        </legend>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="radio"
            name="approval-method"
            checked={method === "qr"}
            onChange={() => onMethodChange("qr")}
          />{" "}
          Automatically on the waiting device
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="radio"
            name="approval-method"
            checked={method === "otp"}
            onChange={() => onMethodChange("otp")}
          />{" "}
          Enter a six-digit code
        </label>
      </fieldset>
    </div>
  );
}
