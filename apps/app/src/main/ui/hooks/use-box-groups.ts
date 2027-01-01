import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { randomId } from "@kataria-syntex/app-core/id";
import type { JobWorkBox } from "@kataria-syntex/shared/job-work-flow";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import {
  boxErrors,
  patchTareSkips,
  type BoxErrors,
} from "@/ui/lib/weight-field";

/** One box being typed. `bags` is only carried by challans that had them. */
export type BoxDraft = JobWorkBox & { bags?: string };

/** One lot of yarn being typed, with its boxes. */
export type YarnGroup = {
  key: string;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  boxes: BoxDraft[];
};

/** What one save attempt found wrong: deniers by lot key, boxes by box key. */
export type GroupErrors = {
  deniers: Record<string, string>;
  boxes: Record<string, BoxErrors>;
};

const NO_GROUP_ERRORS: GroupErrors = { deniers: {}, boxes: {} };

/** A new box copies the cones and pack type of the one above it. */
export function blankBox(
  from?: Partial<Pick<BoxDraft, "cones" | "packType">>,
): BoxDraft {
  return {
    key: randomId(),
    boxNo: "",
    cones: from?.cones ?? "",
    grossKg: "",
    packingTareKg: "",
    skipTareIds: [],
    packType: from?.packType ?? "box",
  };
}

/** A new lot goes on with the box or bag of the last row before it. */
export function withPackOf<Group extends YarnGroup>(
  group: Group,
  before: YarnGroup | undefined,
): Group {
  const packType = before?.boxes.at(-1)?.packType;
  return packType
    ? { ...group, boxes: group.boxes.map((box) => ({ ...box, packType })) }
    : group;
}

function without<T>(record: Record<string, T>, key: string) {
  if (!(key in record)) return record;
  const { [key]: _gone, ...rest } = record;
  return rest;
}

/** Puts the caret in one field of a box, wherever the layout drew it. */
export function focusBox(
  root: HTMLElement | null,
  boxKey: string,
  field: string,
): boolean {
  const input = root?.querySelector<HTMLInputElement>(
    `[data-dc-box="${CSS.escape(boxKey)}"][data-dc-field="${field}"]`,
  );
  input?.focus();
  return Boolean(input);
}

/**
 * The lots and boxes of a challan form, its tare items, and every edit to
 * them. An edit replaces only the lot and the box it touches, and the handlers
 * never change, so the other rows do not render again while someone types.
 */
export function useBoxGroups<Group extends YarnGroup>(
  formRef: RefObject<HTMLElement | null>,
  start: () => Group[],
  blank: () => Group,
  startTare: readonly TareItemSnapshot[],
) {
  const [groups, setGroups] = useState(start);
  const [tareItems, setTareItems] = useState([...startTare]);
  const [errors, setErrors] = useState(NO_GROUP_ERRORS);
  const blankRef = useRef(blank);
  /** The box that takes the caret once it is on screen. */
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    if (
      focusNext.current &&
      focusBox(formRef.current, focusNext.current, "grossKg")
    )
      focusNext.current = null;
  }, [formRef, groups]);

  const patchGroup = useCallback((groupKey: string, change: Partial<Group>) => {
    setGroups((current) =>
      current.map((group) =>
        group.key === groupKey ? { ...group, ...change } : group,
      ),
    );
    if ("denier" in change)
      setErrors((current) => {
        const deniers = without(current.deniers, groupKey);
        return deniers === current.deniers ? current : { ...current, deniers };
      });
  }, []);
  const addGroup = useCallback(() => {
    setGroups((current) => [
      ...current,
      withPackOf(blankRef.current(), current.at(-1)),
    ]);
  }, []);
  const removeGroup = useCallback((groupKey: string) => {
    setGroups((current) => {
      const next = current.filter((group) => group.key !== groupKey);
      return next.length ? next : [blankRef.current()];
    });
  }, []);

  const patchBox = useCallback((boxKey: string, change: Partial<BoxDraft>) => {
    setGroups((current) =>
      current.map((group) =>
        group.boxes.some((box) => box.key === boxKey)
          ? {
              ...group,
              boxes: group.boxes.map((box) =>
                box.key === boxKey ? { ...box, ...change } : box,
              ),
            }
          : group,
      ),
    );
    setErrors((current) => {
      const boxes = without(current.boxes, boxKey);
      return boxes === current.boxes ? current : { ...current, boxes };
    });
  }, []);
  const addBox = useCallback((groupKey: string) => {
    const key = randomId();
    focusNext.current = key;
    setGroups((current) =>
      current.map((group) =>
        group.key === groupKey
          ? {
              ...group,
              boxes: [...group.boxes, { ...blankBox(group.boxes.at(-1)), key }],
            }
          : group,
      ),
    );
  }, []);
  const removeBox = useCallback((boxKey: string) => {
    setGroups((current) =>
      current.map((group) =>
        group.boxes.length > 1 && group.boxes.some((box) => box.key === boxKey)
          ? { ...group, boxes: group.boxes.filter((box) => box.key !== boxKey) }
          : group,
      ),
    );
  }, []);

  const patchSkips = useCallback(
    (change: Parameters<typeof patchTareSkips>[1]) =>
      setGroups((current) =>
        current.map((group) => {
          const boxes = patchTareSkips(group.boxes, change);
          return boxes.some((box, index) => box !== group.boxes[index])
            ? { ...group, boxes }
            : group;
        }),
      ),
    [],
  );
  const changeTareItems = useCallback(
    (next: TareItemSnapshot[]) => {
      setTareItems(next);
      patchSkips({ keep: next });
    },
    [patchSkips],
  );
  const skipTare = useCallback(
    (itemId: string, rowKeys: readonly string[], skip: boolean) =>
      patchSkips({ itemId, rowKeys, skip }),
    [patchSkips],
  );

  /** Marks what stops a save and returns its messages in page order. */
  const check = (
    shown: readonly Group[],
    weight: "required" | "optional",
  ): string[] => {
    const found: GroupErrors = { deniers: {}, boxes: {} };
    const messages: string[] = [];
    for (const group of shown) {
      if (!group.denier.trim()) {
        found.deniers[group.key] = "Choose a denier.";
        messages.push("Choose a denier.");
      }
      for (const box of group.boxes) {
        const issues = boxErrors(box, tareItems, weight);
        const texts = Object.values(issues);
        if (!texts.length) continue;
        found.boxes[box.key] = issues;
        messages.push(...texts);
      }
    }
    setErrors(found);
    return messages;
  };

  return {
    groups,
    setGroups,
    tareItems,
    errors,
    /** Puts the caret on the weight of this box at the next draw. */
    focusWeightOf: (boxKey: string) => {
      focusNext.current = boxKey;
    },
    changeTareItems,
    check,
    addGroup,
    edits: {
      patchGroup,
      removeGroup,
      patchBox,
      addBox,
      removeBox,
      skipTare,
    },
  };
}

export type GroupEdits<Group extends YarnGroup> = ReturnType<
  typeof useBoxGroups<Group>
>["edits"];

/** The numbers each lot would get on saving, its own and its first box's, and
 *  the serial of its first row. */
export function groupNumbers(
  groups: readonly (YarnGroup & { lotId?: string | null })[],
  nextLot: number | undefined,
  nextBox: number | undefined,
) {
  let lot = nextLot;
  let box = nextBox;
  let row = 1;
  return groups.map((group) => {
    const own = { lot: "", box, row };
    row += group.boxes.length;
    if (lot !== undefined && !group.lotNo.trim() && !group.lotId) {
      own.lot = String(lot);
      lot += 1;
    }
    if (box !== undefined)
      box += group.boxes.filter((entry) => !entry.boxNo.trim()).length;
    return own;
  });
}

/** The number each box would get, blank where one is typed or not known yet. */
export function boxNumbers(
  boxes: readonly BoxDraft[],
  first: number | undefined,
): string[] {
  let next = first;
  return boxes.map((box) => {
    if (next === undefined || box.boxNo.trim()) return "";
    next += 1;
    return String(next - 1);
  });
}
