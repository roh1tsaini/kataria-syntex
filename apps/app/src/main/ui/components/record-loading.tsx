import { TextBar } from "./motion";
import { RecordTable, type RecordColumn } from "./record-view";

/** The lists inside a record while they load, for the record and its frame. */
type LoadingColumn = Omit<RecordColumn<number>, "cell">;

function LoadingTable({
  label,
  columns,
  rows,
}: {
  label: string;
  /** Each column with the width of its bar, or what stands in for it. */
  columns: readonly (LoadingColumn & { bar: string })[];
  rows: number;
}) {
  return (
    <div role="status" aria-label={`Loading ${label.toLowerCase()}…`}>
      <div aria-hidden>
        <RecordTable
          label={label}
          columns={columns.map(({ bar, ...column }) => ({
            ...column,
            cell: () =>
              column.key === "shade" ? (
                <span className={bar} />
              ) : (
                <TextBar className={bar} />
              ),
          }))}
          rows={Array.from({ length: rows }, (_, row) => row)}
          rowKey={(row) => row}
        />
      </div>
    </div>
  );
}

export function OrderHistoryLoading({ rows = 3 }: { rows?: number }) {
  return (
    <LoadingTable
      label="Order history"
      rows={rows}
      columns={[
        { key: "date", label: "Date", phone: "meta", bar: "w-20" },
        {
          key: "what",
          label: "What happened",
          phone: "lead",
          className: "whitespace-nowrap",
          bar: "w-24",
        },
        { key: "record", label: "Record", phone: "meta", bar: "w-16" },
        {
          key: "cones",
          label: "Cones",
          numeric: true,
          phone: "tail",
          phoneUnit: "cones",
          bar: "w-10",
        },
        {
          key: "weight",
          label: "Weight (kg)",
          numeric: true,
          phone: "meta",
          phoneUnit: "kg",
          bar: "w-14",
        },
        { key: "note", label: "Note", phone: "meta", bar: "w-28" },
      ]}
    />
  );
}

/** Color recipes of one color, named by denier, or of one denier by color. */
export function MasterRecipesLoading({ kind }: { kind: "color" | "quality" }) {
  return (
    <LoadingTable
      label="Color recipes"
      rows={2}
      columns={[
        {
          key: "name",
          label: kind === "color" ? "Denier" : "Color",
          phone: "lead",
          bar: "w-20",
        },
        {
          key: "shade",
          label: "Shade",
          phone: "tail",
          className: "master-recipe-shade-col",
          bar: "master-recipe-swatch-bar",
        },
        { key: "note", label: "Note", phone: "meta", bar: "w-40" },
      ]}
    />
  );
}
