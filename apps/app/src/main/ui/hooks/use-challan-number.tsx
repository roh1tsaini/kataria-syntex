import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  challanNumberHolder,
  challanNumberTaken,
} from "@kataria-syntex/app-core/errors";
import { checkChallanNumber } from "@kataria-syntex/app-core/operation-registers";
import type { TypedChallanNumber } from "@kataria-syntex/shared/challan";
import {
  formatOperationNumber,
  numberAffixes,
  readOperationNumber,
  type ChallanNumberHolder,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import {
  ChallanNumberDialog,
  ChallanNumberControl,
  type ChallanNumberQuestion,
} from "@/ui/components/challan-number";
import type { TitleNumber } from "@/ui/components/heading-text";
import { toast } from "@/ui/components/toast";
import { useWideLayout } from "./use-form-factor";

const NOTICE = "challan-number";

type Field = { value: string; refused: boolean };

/**
 * The number in the heading of a challan form, and what happens when someone
 * types another one (spec.md, Numbering). Nothing is taken here: the check only
 * answers early, and the save decides.
 */
export function useChallanNumber({
  companyId,
  type,
  typeKey,
  date,
  saved,
  part,
  disabled,
  onResume,
}: {
  companyId: string;
  /** Null where there is no number to change: no challan, a draft, no type. */
  type: ChallanTypeSetting | null;
  /** The choice in the form. Another one drops a typed number. */
  typeKey: string | null;
  date: string;
  saved: { id: string; challanNo: string | null } | null;
  /** Which side of the title's slash the number is on. */
  part: TitleNumber["part"];
  disabled: boolean;
  /** Runs a save that waited for the number to be settled. */
  onResume: (print: boolean) => void;
}) {
  const wide = useWideLayout();
  const [typed, setTyped] = useState<TypedChallanNumber | null>(null);
  const [field, setField] = useState<Field | null>(null);
  const [checking, setChecking] = useState(false);
  const [question, setQuestion] = useState<ChallanNumberQuestion | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /** The phone header's button, which the popup gives the focus back to. */
  const opener = useRef<Element | null>(null);
  /** The newest check. An older answer is ignored. */
  const run = useRef(0);
  const waiting = useRef<boolean | null>(null);

  const savedNo = saved?.challanNo ?? null;
  const own =
    savedNo !== null && type
      ? readOperationNumber(savedNo, type.prefix, type.suffix)
      : null;
  const editable = type !== null && (savedNo === null || own !== null);
  const base = savedNo === null ? (type?.nextNumber ?? null) : own;
  const name = (number: number) =>
    type ? formatOperationNumber(type.prefix, number, type.suffix) : "";
  const shown =
    typed && type
      ? name(typed.number)
      : (savedNo ?? type?.nextChallanNo ?? null);

  const [heldKey, setHeldKey] = useState(typeKey);
  if (heldKey !== typeKey) {
    setHeldKey(typeKey);
    setTyped(null);
    setField(null);
    setQuestion(null);
    setChecking(false);
  }
  useEffect(
    () => () => {
      run.current += 1;
    },
    [typeKey],
  );

  const focusField = () =>
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  const close = (next: TypedChallanNumber | null) => {
    // The popup goes at once, so the focus is handed back here.
    const back =
      question !== null || document.activeElement === inputRef.current;
    run.current += 1;
    toast.dismiss(NOTICE);
    setTyped(next);
    setField(null);
    setChecking(false);
    setQuestion(null);
    if (!back) return;
    requestAnimationFrame(() => {
      const target = buttonRef.current ?? opener.current;
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    });
  };
  const refuse = (holder: ChallanNumberHolder, number: number) => {
    const { title, description } = challanNumberTaken(holder);
    setChecking(false);
    setField({ value: String(number), refused: true });
    toast.error(title, { id: NOTICE, description });
  };

  async function settle(number: number, again: boolean) {
    if (!type) return;
    const current = (run.current += 1);
    setChecking(true);
    toast.dismiss(NOTICE);
    // Offline or a failed check settles nothing: the save answers instead.
    const answer = await checkChallanNumber({
      company: companyId,
      typeId: type.id,
      date,
      number,
      record: saved?.id ?? null,
    }).catch(() => null);
    if (current !== run.current) return;
    if (answer?.holder) return refuse(answer.holder, number);
    const next = answer?.next ?? type.nextNumber;
    const ahead = number > next;
    // A new date repeats the check, never a question already answered.
    const asked = again && typed !== null;
    if (
      (savedNo !== null && !asked) ||
      (ahead && !(asked && typed.continues))
    ) {
      setChecking(false);
      setQuestion({
        from: savedNo,
        to: name(number),
        next: ahead ? name(next) : null,
        after: name(answer?.after ?? number + 1),
        number,
      });
      return;
    }
    close({ number, continues: asked ? typed.continues : false });
  }

  const accept = () => {
    if (!field || checking) return;
    const number = Number(field.value);
    // An empty field keeps what was there.
    if (!number) return close(typed);
    if (number === base) return close(null);
    if (number === typed?.number) return close(typed);
    void settle(number, false);
  };
  const cancelQuestion = () => {
    if (!question) return;
    setQuestion(null);
    setField({ value: String(question.number), refused: false });
    if (wide) focusField();
  };
  const open = useCallback(() => {
    if (base === null) return;
    opener.current = document.activeElement;
    setField({ value: String(typed?.number ?? base), refused: false });
  }, [base, typed]);

  // A type that restarts on 1 April has other numbers in another year.
  const year = type?.resetOnFinancialYear ? financialYearKey(date) : "";
  const heldYear = useRef(year);
  const recheck = useRef(() => {});
  const resume = useRef(onResume);
  useLayoutEffect(() => {
    resume.current = onResume;
    recheck.current = () => {
      if (typed) void settle(typed.number, true);
    };
  });
  useEffect(() => {
    if (!year || heldYear.current === year) return;
    heldYear.current = year;
    recheck.current();
  }, [year]);

  const unsettled = field !== null || checking || question !== null;
  useEffect(() => {
    if (waiting.current === null) return;
    if (!unsettled) {
      const print = waiting.current;
      waiting.current = null;
      resume.current(print);
    } else if (!checking && question === null) waiting.current = null;
  }, [unsettled, checking, question]);

  /** True when the save has to wait for the number, and carries on by itself. */
  const holdSave = (print: boolean): boolean => {
    if (!unsettled) return false;
    if (field?.refused) {
      toast.error("Enter another challan number", { id: NOTICE });
      focusField();
    } else {
      waiting.current = print;
      accept();
    }
    return true;
  };
  /** True when the save was refused over its number, which the field shows. */
  const refused = (error: unknown): boolean => {
    const holder = challanNumberHolder(error);
    const number = typed?.number ?? own;
    if (!holder || number === null || !editable) return false;
    refuse(holder, number);
    focusField();
    return true;
  };

  const affixes = numberAffixes(type?.prefix ?? "", type?.suffix);
  const input = {
    value: field?.value ?? "",
    refused: field?.refused ?? false,
    onChange: (value: string) => {
      run.current += 1;
      setChecking(false);
      setField({
        value: value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 9),
        refused: false,
      });
    },
    onAccept: accept,
  };
  const parts = {
    ...affixes,
    digits: String(typed?.number ?? base ?? ""),
  };
  const titleNumber: TitleNumber | undefined =
    editable && base !== null
      ? {
          part,
          parts,
          edit: {
            label: "Change challan number",
            disabled,
            open,
            control: (
              <ChallanNumberControl
                parts={parts}
                editing={wide && field !== null}
                disabled={disabled}
                input={input}
                buttonRef={buttonRef}
                inputRef={inputRef}
                onOpen={open}
                onCancel={() => close(typed)}
              />
            ),
          },
        }
      : undefined;
  const dialog = type ? (
    <ChallanNumberDialog
      field={wide ? null : field}
      affixes={affixes}
      input={input}
      checking={checking}
      question={question}
      inputRef={inputRef}
      onCancelField={() => close(typed)}
      onCancelQuestion={cancelQuestion}
      onAnswer={(continues) =>
        question && close({ number: question.number, continues })
      }
    />
  ) : null;

  return {
    shown,
    typed: typed ?? undefined,
    titleNumber,
    dialog,
    holdSave,
    refused,
    reset: () => close(null),
  };
}
