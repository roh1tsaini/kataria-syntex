import { useId, useRef, useState } from "react";
import { Monitor, MonitorSmartphone, Printer } from "lucide-react";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  DOCUMENT_SHEETS,
  parsePages,
  placeOnSheet,
  SHEETS,
  sheetsFor,
  type PrintDocument,
  type PrintOptions,
  type PrintStation,
  type SheetSize,
  type StationPrinter,
} from "@kataria-syntex/shared/printing-core";
import type { PaperRecord } from "@/lib/challan-paper";
import { printOnStation } from "@/lib/follow-print";
import {
  rememberPrint,
  startingOptions,
  startingPrinter,
} from "@/lib/print-stations";
import { SettingsRow } from "@/ui/components/settings-group";
import { Button } from "@/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Input } from "@/ui/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { Stepper } from "@/ui/components/ui/stepper";
import { Switch } from "@/ui/components/ui/switch";
import "./print-sheet.css";

/**
 * Printing on another PC. Without a chosen PC it asks where first; then one
 * short form with only what that printer can do.
 */
export function PrintSheet({
  record,
  document,
  stations,
  station: chosen,
  local,
  onClose,
}: {
  record: PaperRecord;
  document: PrintDocument;
  stations: readonly PrintStation[];
  station: PrintStation | null;
  local: () => void;
  onClose: () => void;
}) {
  const [station, setStation] = useState(chosen);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        presentation="form"
        className="print-sheet"
        // The form has Cancel, and a popup has one way to close.
        showCloseButton={!station}
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>
            {station ? `Print on ${station.name}` : "Print"}
          </DialogTitle>
        </DialogHeader>
        {station ? (
          <PrintForm
            record={record}
            document={document}
            station={station}
            onClose={onClose}
          />
        ) : (
          <div className="action-sheet-options">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onClose();
                local();
              }}
            >
              <MonitorSmartphone aria-hidden />
              This device
            </Button>
            {stations.map((place) => (
              <Button
                key={place.id}
                type="button"
                variant="outline"
                onClick={() => setStation(place)}
              >
                <Monitor aria-hidden />
                <span className="truncate">{place.name}</span>
              </Button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PrintForm({
  record,
  document,
  station,
  onClose,
}: {
  record: PaperRecord;
  document: PrintDocument;
  station: PrintStation;
  onClose: () => void;
}) {
  const id = useId();
  const [printer, setPrinter] = useState(() =>
    startingPrinter(station, document),
  );
  const [options, setOptions] = useState<PrintOptions | null>(() =>
    printer ? startingOptions(station, document, printer) : null,
  );
  const [range, setRange] = useState(false);
  const [wrongPages, setWrongPages] = useState(false);
  // One id for this sheet: a second tap is the same job.
  const job = useRef<string | null>(null);
  const pagesRef = useRef<HTMLInputElement>(null);
  if (!printer || !options) return null;

  const change = (patch: Partial<PrintOptions>) =>
    setOptions({ ...options, ...patch });
  const choosePrinter = (next: StationPrinter) => {
    setPrinter(next);
    setOptions({
      ...startingOptions(station, document, next),
      copies: Math.min(options.copies, next.maxCopies),
      pages: options.pages,
    });
  };
  const submit = () => {
    if (job.current) return;
    const pages = range ? options.pages.trim() : "";
    if (range && !parsePages(pages)?.length) {
      setWrongPages(true);
      pagesRef.current?.focus();
      return;
    }
    job.current = randomId();
    const asked = { ...options, pages };
    rememberPrint(station.id, document, printer.name, asked);
    void printOnStation(
      {
        id: job.current,
        station: station.id,
        printer: printer.name,
        company: record.companyId,
        kind: record.kind,
        record: record.id,
        document,
        options: asked,
      },
      station.name,
    );
    onClose();
  };

  return (
    <>
      <form
        id={id}
        noValidate
        className="print-sheet-body"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          submit();
        }}
      >
        <div className="settings-list">
          <SettingsRow label="Printer">
            <Choice
              label="Printer"
              items={station.printers.map(({ name, label }) => ({
                value: name,
                label,
              }))}
              value={printer.name}
              onChange={(name) => {
                const next = station.printers.find(
                  (entry) => entry.name === name,
                );
                if (next) choosePrinter(next);
              }}
            />
          </SettingsRow>
          <SettingsRow label="Copies">
            <Stepper
              label="Copies"
              value={options.copies}
              min={1}
              max={printer.maxCopies}
              step={1}
              onChange={(copies) => change({ copies })}
            />
          </SettingsRow>
          <SettingsRow
            label="Paper size"
            hint={sheetNote(document, options.sheet)}
          >
            <Choice
              label="Paper size"
              items={sheetsFor(printer, document).map((size) => ({
                value: size,
                label: SHEETS[size].label,
              }))}
              value={options.sheet}
              onChange={(sheet) => change({ sheet })}
            />
          </SettingsRow>
          <SettingsRow
            label="Pages"
            tone={wrongPages ? "error" : undefined}
            hint={wrongPages ? "Type pages such as 1-3 or 2, 5." : undefined}
          >
            <div className="print-sheet-pages">
              {range && (
                <Input
                  ref={pagesRef}
                  aria-label="Page numbers"
                  aria-invalid={wrongPages}
                  placeholder="1-3"
                  autoComplete="off"
                  maxLength={60}
                  value={options.pages}
                  onChange={(event) => {
                    setWrongPages(false);
                    change({ pages: event.target.value });
                  }}
                />
              )}
              <SlidingChoiceGroup
                role="group"
                aria-label="Pages"
                className="segmented-choice"
              >
                {[false, true].map((some) => (
                  <Button
                    key={String(some)}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={range === some}
                    data-choice-item=""
                    onClick={() => {
                      setRange(some);
                      setWrongPages(false);
                      if (some)
                        requestAnimationFrame(() => pagesRef.current?.focus());
                    }}
                  >
                    <SlidingChoiceIndicator active={range === some} />
                    {some ? "Range" : "All"}
                  </Button>
                ))}
              </SlidingChoiceGroup>
            </div>
          </SettingsRow>
          {options.twoSided !== null && (
            <SettingsRow label="Two-sided">
              <Switch
                aria-label="Two-sided"
                checked={options.twoSided}
                onCheckedChange={(twoSided) => change({ twoSided })}
              />
            </SettingsRow>
          )}
          {options.color !== null && (
            <SettingsRow label="Color">
              <Switch
                aria-label="Color"
                checked={options.color}
                onCheckedChange={(color) => change({ color })}
              />
            </SettingsRow>
          )}
        </div>
      </form>
      <DialogFooter className="ui-responsive-footer">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" form={id}>
          <Printer aria-hidden />
          Print
        </Button>
      </DialogFooter>
    </>
  );
}

function Choice<Value extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <div className="print-sheet-choice">
      <Select
        items={items}
        value={value}
        sheetTitle={label}
        onValueChange={(next) => {
          if (next) onChange(next);
        }}
      >
        <SelectTrigger aria-label={label} layout="field">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** One line when the paper is not the document's own. */
function sheetNote(
  document: PrintDocument,
  sheet: SheetSize,
): string | undefined {
  const own = DOCUMENT_SHEETS[document].size;
  if (own === sheet) return undefined;
  const { scale } = placeOnSheet(document, sheet);
  const made = `Made for ${SHEETS[own].label}`;
  return scale === 1
    ? `${made}, keeps its real size.`
    : `${made}, scaled to ${Math.round(scale * 100)}%.`;
}
