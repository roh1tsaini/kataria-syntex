import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

type BackAction = { onBack: () => void; disabled?: boolean; label: string };
type Entry = { id: symbol; action: BackAction };
const BackContext = createContext<{
  entries: Entry[];
  setEntries: React.Dispatch<React.SetStateAction<Entry[]>>;
} | null>(null);

export function ShellBackProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  return (
    <BackContext.Provider value={{ entries, setEntries }}>
      {children}
    </BackContext.Provider>
  );
}

export function useShellBackAction(action: BackAction | null) {
  const context = useContext(BackContext);
  const setEntries = context?.setEntries;
  const id = useRef(Symbol());
  const latest = useRef(action);
  latest.current = action;
  const enabled = action !== null;
  useEffect(() => {
    if (!setEntries || !enabled || !latest.current) return;
    const key = id.current;
    const initial = latest.current;
    setEntries((entries) => [
      ...entries,
      {
        id: key,
        action: { ...initial, onBack: () => latest.current?.onBack() },
      },
    ]);
    return () =>
      setEntries((entries) => entries.filter((entry) => entry.id !== key));
  }, [enabled, setEntries]);
  const disabled = action?.disabled;
  const label = action?.label;
  useEffect(() => {
    if (!setEntries || label === undefined) return;
    const key = id.current;
    setEntries((entries) =>
      entries.map((entry) =>
        entry.id === key
          ? {
              ...entry,
              action: { label, disabled, onBack: entry.action.onBack },
            }
          : entry,
      ),
    );
  }, [setEntries, disabled, label]);
}

export function useShellBack() {
  return useContext(BackContext)?.entries.at(-1)?.action ?? null;
}
