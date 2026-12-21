/**
 * Companies, parties and the denier list: the shared reference data every
 * entry form picks from. Loaded once per visit and kept
 * across pages; the active company is a per-account preference, wiped with
 * every account reset (spec.md Section 13).
 */
import { create } from "zustand";

import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { Company, Party, Quality } from "@kataria-syntex/shared/business";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type {
  MasterRecord,
  PartyMasterRecord,
} from "@kataria-syntex/shared/masters";

import {
  createParty,
  createQuality,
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
  addParty: (
    name: string,
    deliveryAddress?: string,
  ) => Promise<PartyMasterRecord>;
  addQuality: (name: string) => Promise<Quality>;
};

const ACTIVE_KEY = "ks-active-company";
const OWNED_KEY = "ks-active-company.owned";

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

const byName = <T extends { name: string }>(a: T, b: T) =>
  a.name.localeCompare(b.name);

let flight: Promise<void> | null = null;
let generation = 0;

const activeCompanyListeners = new Set<(companyId: string) => void>();

/**
 * Runs `listener` with the active company each time a load resolves one over
 * no company at all. Boot seeds the landing route before companies arrive, so
 * a company-scoped register answers nothing there; this is that second pass,
 * and it never guesses a company from stored state. Returns the unsubscribe.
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
    const started = generation;
    const uid = accountId();
    flight = (async () => {
      const companyFlight = listCompanies().then((companies) => {
        if (started !== generation || accountId() !== uid) return;
        const earlier = get().activeCompanyId;
        let active = earlier ?? (uid ? readActive(uid) : null);
        if (!active || !companies.companies.some((row) => row.id === active)) {
          active = companies.companies[0]?.id ?? null;
          if (uid && active) writeActive(uid, active);
        }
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
        listParties(),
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

  addParty: async (name, deliveryAddress) => {
    const started = generation;
    const { party } = await createParty(name, deliveryAddress);
    if (started !== generation) return party;
    // Patch the full record, locations included, into the master-list cache
    // so a quick-added delivery address is selectable without a refetch.
    refreshMasterList("party", party);
    set((state) => ({
      parties: [...state.parties, { id: party.id, name: party.name }].sort(
        byName,
      ),
    }));
    return party;
  },

  addQuality: async (name) => {
    const started = generation;
    const { quality } = await createQuality(name);
    if (started !== generation) return quality;
    refreshMasterList("quality");
    set((state) => ({ qualities: [...state.qualities, quality].sort(byName) }));
    return quality;
  },
}));

// Logout, 401 and a fresh sign-in all invoke invalidateDataCaches(): the
// snapshot and every stored company pointer die there, nowhere else.
registerDataCache(() => {
  generation += 1;
  flight = null;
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
