import type { ReactNode } from "react";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { RecordSection, RecordTable, type RecordColumn } from "./record-view";
import { RegisterCard, RegisterCardHead } from "./register-card";
import "./challan-types.css";

/** The name the custom list's size is remembered under. */
export const CUSTOM_CHALLANS_LIST = "Custom challans";

export const NOT_SET_UP = "Not set up yet";

export type ChallanTypeRow = {
  id: string;
  name: ReactNode;
  /** Null while the challan is not set up. */
  next: ReactNode;
  onOpen?: () => void;
  /** Left out for someone who may only look. */
  actions?: ReactNode;
};

function ChallanTypeList({
  label,
  rows,
}: {
  label: string;
  rows: readonly ChallanTypeRow[];
}) {
  const phone = useFormFactor();
  const name = (row: ChallanTypeRow, className: string) =>
    row.onOpen ? (
      <button
        type="button"
        className={`${className} text-left`}
        onClick={row.onOpen}
      >
        {row.name}
      </button>
    ) : (
      <span className={className}>{row.name}</span>
    );
  if (phone)
    return (
      <RegisterCard>
        <ul className="receipt-cards" aria-label={label}>
          {rows.map((row, index) => (
            <li
              key={row.id}
              className="receipt-card"
              data-last={index === rows.length - 1 ? "" : undefined}
            >
              <RegisterCardHead actions={row.actions}>
                {name(row, "receipt-title")}
                <p className="receipt-details">
                  {row.next === null ? NOT_SET_UP : <>Next number {row.next}</>}
                </p>
              </RegisterCardHead>
            </li>
          ))}
        </ul>
      </RegisterCard>
    );
  const columns: RecordColumn<ChallanTypeRow>[] = [
    {
      key: "name",
      label: "Name",
      className: "challan-type-col-name",
      cell: (row) => name(row, "record-link"),
    },
    {
      key: "next",
      label: "Next number",
      numeric: true,
      cell: (row) =>
        row.next ?? <span className="record-cell-muted">{NOT_SET_UP}</span>,
    },
    ...(rows.some((row) => row.actions)
      ? [
          {
            key: "actions",
            label: "Actions",
            numeric: true,
            className: "challan-type-col-actions",
            cell: (row: ChallanTypeRow) => (
              <div className="register-row-actions">{row.actions}</div>
            ),
          },
        ]
      : []),
  ];
  return (
    <RecordTable
      label={label}
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
    />
  );
}

/** Challan settings: the two fixed challans, then the firm's own. */
export function ChallanTypeLists({
  fixed,
  custom,
  none,
}: {
  fixed: readonly ChallanTypeRow[];
  /** Null for someone who sees job work challans only. */
  custom: readonly ChallanTypeRow[] | null;
  /** Said in place of an empty custom list. */
  none: ReactNode;
}) {
  return (
    <div className="challan-type-lists">
      <RecordSection title="Delivery Challan">
        <ChallanTypeList label="Delivery Challan" rows={fixed} />
      </RecordSection>
      {custom && (
        <RecordSection title="Custom challans">
          {custom.length ? (
            <ChallanTypeList label="Custom challans" rows={custom} />
          ) : (
            <p className="record-empty">{none}</p>
          )}
        </RecordSection>
      )}
    </div>
  );
}
