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
const BackContext = createContext<BackAction | null>(null);
const RegisterBackContext = createContext<React.Dispatch<
  React.SetStateAction<Entry[]>
> | null>(null);

export function ShellBackProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  return (
    <RegisterBackContext.Provider value={setEntries}>
      <BackContext.Provider value={entries.at(-1)?.action ?? null}>
        {children}
      </BackContext.Provider>
    </RegisterBackContext.Provider>
  );
}

export function useShellBackAction(action: BackAction | null) {
  const setEntries = useContext(RegisterBackContext);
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
    setEntries((entries) => {
      const index = entries.findIndex((entry) => entry.id === key);
      const entry = entries[index];
      if (
        !entry ||
        (entry.action.label === label && entry.action.disabled === disabled)
      )
        return entries;
      const next = [...entries];
      next[index] = {
        id: key,
        action: { label, disabled, onBack: entry.action.onBack },
      };
      return next;
    });
  }, [setEntries, disabled, label]);
}

export function useShellBack() {
  return useContext(BackContext);
}
