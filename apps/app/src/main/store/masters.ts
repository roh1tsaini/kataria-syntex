/**
 * Companies, parties and the denier list: the shared reference data every
 * entry form picks from. Loaded once per visit and kept
 * across pages; the active company is a per-account preference, wiped with
 * every account reset.
 */
import { setLoadedShapeCompany } from "@/ui/lib/loaded-shape";
import { create } from "zustand";

import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { ACCESS_AREAS, canView } from "@kataria-syntex/shared/access";
import type { Company, Party, Quality } from "@kataria-syntex/shared/business";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { MasterRecord } from "@kataria-syntex/shared/masters";

import {
  listCompanies,
  listParties,
  listQualities,
  masterListQuery,
} from "@/lib/masters-api";
import { appQueryClient, registerAccountKey } from "@/lib/query";

type MastersState = {
  /** False until the first successful load; pages show skeletons under it. */
  loaded: boolean;
  companiesLoaded: boolean;
  companies: Company[];
  parties: Party[];
  qualities: Quality[];
  /** The register and every new entry default to this company. */
  activeCompanyId: string | null;
  /** One shared flight; concurrent callers await the same fetch. Rejects on
   *  failure, and the next call retries. */
  load: (refresh?: boolean) => Promise<void>;
  acceptRecord: (record: MasterRecord) => void;
  removeRecord: (kind: MasterKind, id: string) => void;
  setActiveCompany: (id: string) => void;
};

const ACTIVE_KEY = "threads-active-company";
const OWNED_KEY = "threads-active-company.owned";

function accountId(): string | null {
  return useAuth.getState().user?.id ?? null;
}

function readActive(id: string): string | null {
  try {
    return localStorage.getItem(`${ACTIVE_KEY}.${id}`);
  } catch {
    return null;
  }
}

/**
 * The firm that was open when the caches were wiped. An access change or an
 * ended session wipes them too, and the same person then carries on in the
 * firm they were working in, never in another one without a word. A sign-out
 * drops it.
 */
let interrupted: { account: string; company: string } | null = null;
useAuth.subscribe(({ status, endedReason }) => {
  if (status === "guest" && endedReason !== "expired") interrupted = null;
});

function lastCompany(account: string): string | null {
  return interrupted?.account === account
    ? interrupted.company
    : readActive(account);
}

/**
 * The company this account had open last, while the list that confirms it is
 * still on its way. Good for reading ahead only: a page shows nothing of it
 * before `load` has found it in the list.
 */
export function expectedCompanyId(): string | null {
  const { activeCompanyId, companiesLoaded } = useMasters.getState();
  const uid = accountId();
  if (activeCompanyId || companiesLoaded || !uid) return activeCompanyId;
  return lastCompany(uid);
}

/** Accounts that currently hold a stored choice, so a reset can clear them. */
function ownedAccounts(): string[] {
  try {
    const raw = localStorage.getItem(OWNED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

function writeActive(id: string, value: string | null): void {
  try {
    if (value) localStorage.setItem(`${ACTIVE_KEY}.${id}`, value);
    else localStorage.removeItem(`${ACTIVE_KEY}.${id}`);
    const owned = ownedAccounts();
    if (value && !owned.includes(id)) {
      localStorage.setItem(OWNED_KEY, JSON.stringify([...owned, id]));
    }
  } catch {
    // storage refused, so the choice still applies for this session
  }
}

function clearStored(): void {
  try {
    for (const id of ownedAccounts()) {
      localStorage.removeItem(`${ACTIVE_KEY}.${id}`);
    }
    localStorage.removeItem(OWNED_KEY);
  } catch {
    // nothing persisted to clear
  }
}

/** The areas whose screens name parties (the server's picker rule). */
const PARTY_AREAS = ["orders", "job_work", "challans", "masters"] as const;

const byName = <T extends { name: string }>(a: T, b: T) =>
  a.name.localeCompare(b.name);

let flight: Promise<void> | null = null;
let generation = 0;

const activeCompanyListeners = new Set<(companyId: string) => void>();

/**
 * Runs `listener` with the active company each time a load resolves one over
 * no company at all. Boot seeds the landing route before companies arrive, for
 * the company that was open last; this is the second pass, for a device that
 * has none stored or whose company is gone. Returns the unsubscribe.
 */
export function onActiveCompanyReady(
  listener: (companyId: string) => void,
): () => void {
  activeCompanyListeners.add(listener);
  return () => {
    activeCompanyListeners.delete(listener);
  };
}

function refreshMasterList(kind: MasterKind, record?: MasterRecord) {
  const account = registerAccountKey(useAuth.getState().user);
  if (!account) return;
  void appQueryClient.invalidateQueries({
    queryKey: ["master-register", account, kind],
  });
  if (record)
    appQueryClient.setQueryData(["master-detail", account, kind, record.id], {
      record,
    });
  // With the saved record in hand, patch the cached list instead of
  // refetching it. Without a record (a list changed elsewhere) the list
  // invalidates and refetches as before.
  const filters = { queryKey: ["master-list", account, kind], exact: false };
  void appQueryClient.cancelQueries(filters);
  if (record) {
    const { queryKey } = masterListQuery(account, kind);
    appQueryClient.setQueryData(queryKey, (current) =>
      current
        ? {
            ...current,
            records: [
              ...current.records.filter((row) => row.id !== record.id),
              record,
            ],
          }
        : current,
    );
  } else {
    void appQueryClient.invalidateQueries(filters);
  }
}

export const useMasters = create<MastersState>()((set, get) => ({
  loaded: false,
  companiesLoaded: false,
  companies: [],
  parties: [],
  qualities: [],
  activeCompanyId: null,

  load: (refresh = false) => {
    if (flight) return flight;
    if (get().loaded && !refresh) return Promise.resolve();
    // With no area open there is nothing these lists could fill, and the
    // server would only refuse them.
    const user = useAuth.getState().user;
    if (user && !ACCESS_AREAS.some((area) => canView(user, area)))
      return Promise.resolve();
    const started = generation;
    const uid = accountId();
    flight = (async () => {
      const companyFlight = listCompanies().then((companies) => {
        if (started !== generation || accountId() !== uid) return;
        const earlier = get().activeCompanyId;
        let active = earlier ?? (uid ? lastCompany(uid) : null);
        if (!active || !companies.companies.some((row) => row.id === active)) {
          active = companies.companies[0]?.id ?? null;
        }
        if (uid && active && active !== readActive(uid))
          writeActive(uid, active);
        set({
          companiesLoaded: true,
          companies: companies.companies,
          activeCompanyId: active,
        });
        // The first company to arrive is the earliest moment a company-scoped
        // register can read, so that is when the waiting callbacks run.
        if (!earlier && active) {
          for (const listener of [...activeCompanyListeners]) listener(active);
        }
      });
      const [, parties, qualities] = await Promise.all([
        companyFlight,
        // The party list is closed to someone whose areas never show a party.
        !user || PARTY_AREAS.some((area) => canView(user, area))
          ? listParties()
          : { parties: [] },
        listQualities(),
      ]);
      if (started !== generation || accountId() !== uid) return;
      set({
        loaded: true,
        parties: parties.parties,
        qualities: qualities.qualities,
      });
    })().finally(() => {
      if (started === generation) flight = null;
    });
    return flight;
  },

  acceptRecord: (record) => {
    refreshMasterList(record.kind, record);
    const replace = <T extends { id: string; name: string }>(
      rows: T[],
      row: T,
    ) => [...rows.filter((item) => item.id !== row.id), row].sort(byName);
    if (record.kind === "company") {
      set((state) => ({ companies: replace(state.companies, record) }));
      if (!get().activeCompanyId) get().setActiveCompany(record.id);
    } else if (record.kind === "party") {
      set((state) => ({ parties: replace(state.parties, record) }));
    } else if (record.kind === "quality") {
      set((state) => ({ qualities: replace(state.qualities, record) }));
    }
  },

  removeRecord: (kind, id) => {
    refreshMasterList(kind);
    const account = registerAccountKey(useAuth.getState().user);
    if (account) {
      appQueryClient.removeQueries({
        queryKey: ["master-detail", account, kind, id],
      });
    }
    if (kind === "company") {
      const { companies: current, activeCompanyId } = get();
      const companies = current.filter((row) => row.id !== id);
      let nextActive = activeCompanyId;
      if (activeCompanyId === id) {
        nextActive = companies[0]?.id ?? null;
        const uid = accountId();
        if (uid) writeActive(uid, nextActive);
      }
      set({ companies, activeCompanyId: nextActive });
    } else if (kind === "party") {
      set((state) => ({
        parties: state.parties.filter((row) => row.id !== id),
      }));
    } else if (kind === "quality") {
      set((state) => ({
        qualities: state.qualities.filter((row) => row.id !== id),
      }));
    }
  },

  setActiveCompany: (id) => {
    set({ activeCompanyId: id });
    const uid = accountId();
    if (uid) writeActive(uid, id);
  },
}));

// Logout, 401 and a fresh sign-in all invoke invalidateDataCaches(): the
// snapshot and every stored company pointer die there, nowhere else.
registerDataCache(() => {
  generation += 1;
  flight = null;
  const account = accountId();
  const company = useMasters.getState().activeCompanyId;
  if (account && company) interrupted = { account, company };
  clearStored();
  useMasters.setState({
    loaded: false,
    companiesLoaded: false,
    companies: [],
    parties: [],
    qualities: [],
    activeCompanyId: null,
  });
});

// Loading frames read each company's own list shapes, from the same moment the
// app starts to show that company.
useMasters.subscribe(({ activeCompanyId, companies }) => {
  const open = companies.find((company) => company.id === activeCompanyId);
  if (open) setLoadedShapeCompany(open.id, open.name);
});
