import { useLayoutEffect, type ReactNode } from "react";
import { PencilLine, Plus, Trash } from "lucide-react";
import {
  isFixedChallan,
  type ChallanTypeSetting,
} from "@kataria-syntex/shared/challan-core";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { deleteChallanType } from "@kataria-syntex/app-core/operation-registers";
import { useChallanTypes } from "@/lib/challan-types";
import { invalidateFlowQueries } from "@/lib/job-work-flow-queries";
import { useAccess } from "@/ui/hooks/use-access";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { todayIso } from "@/ui/lib/date-iso";
import { rememberLoadedRows } from "@/ui/lib/loaded-shape";
import { useChallanSettings } from "./challan-settings-form";
import {
  CUSTOM_CHALLANS_LIST,
  ChallanTypeLists,
  NOT_SET_UP,
  type ChallanTypeRow,
} from "./challan-type-lists";
import { useConfirm } from "./confirm-dialog";
import { LoadingButton } from "./loading-button";
import { RecordFacts, RecordName } from "./record-view";
import { RegisterActions } from "./register-card";
import { ScreenNotice } from "./screen-notice";
import { toast } from "./toast";
import { Button } from "./ui/button";
import {
  ChallanTypeDetailsSkeleton,
  ChallanTypeFormSkeleton,
  ChallanTypeListsSkeleton,
} from "./work-layer-skeleton";
import { WorkPage } from "./work-page";

function useDeleteChallanType(companyId: string, onDeleted?: () => void) {
  const { confirm, dialog } = useConfirm();
  const remove = (type: ChallanTypeSetting) => {
    void confirm({
      title: `Delete ${type.name}?`,
      description:
        "Challans already made keep their name and number, but print without these terms. This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteChallanType(companyId, type.id);
          onDeleted?.();
          await invalidateFlowQueries(companyId);
          toast.success(`${type.name} deleted`);
        } catch (error) {
          toast.error("Could not delete the challan", {
            description: friendlyError(error),
          });
          throw error;
        }
      },
    });
  };
  return { remove, dialog };
}

/** The firm's challans. A name opens its view, or its form while it is not set
 *  up; the menu lists every action. */
export function ChallanTypesPage({
  companyId,
  onBack,
  onAdd,
  onOpen,
  onEdit,
}: {
  companyId: string;
  onBack: () => void;
  onAdd: () => void;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
}) {
  const query = useChallanTypes(companyId, todayIso());
  const access = useAccess("challans");
  const { remove, dialog } = useDeleteChallanType(companyId);
  const types = query.data?.types;
  const held = types?.filter((type) => type.challanType === "custom").length;
  useLayoutEffect(() => {
    if (held !== undefined) rememberLoadedRows(CUSTOM_CHALLANS_LIST, held);
  }, [held, companyId]);

  const row = (type: ChallanTypeSetting): ChallanTypeRow => {
    const edit = type.ready ? "Edit" : "Set up";
    return {
      id: type.id,
      name: type.name,
      next: type.ready ? type.nextChallanNo : null,
      onOpen: type.ready
        ? () => onOpen(type.id)
        : access.edit
          ? () => onEdit(type.id)
          : undefined,
      actions: access.edit && (
        <RegisterActions
          record={type.name}
          actions={[
            {
              label: edit,
              name: `${edit} ${type.name}`,
              icon: PencilLine,
              onSelect: () => onEdit(type.id),
            },
            ...(access.remove && type.challanType === "custom"
              ? [
                  {
                    label: "Delete",
                    name: `Delete ${type.name}`,
                    icon: Trash,
                    destructive: true,
                    onSelect: () => remove(type),
                  },
                ]
              : []),
          ]}
        />
      ),
    };
  };

  return (
    <WorkPage
      id="challan-types"
      width="compact"
      title="Settings"
      name="Challan settings"
      onBack={onBack}
      actions={
        access.edit ? (
          <Button onClick={onAdd}>
            <Plus aria-hidden />
            Add custom challan
          </Button>
        ) : undefined
      }
    >
      {dialog}
      {types ? (
        <ChallanTypeLists
          fixed={types.filter((type) => type.challanType !== "custom").map(row)}
          custom={
            access.view
              ? types.filter((type) => type.challanType === "custom").map(row)
              : null
          }
          none="None yet"
        />
      ) : query.isError ? (
        <ScreenNotice
          tone="error"
          action={
            <Button
              size="sm"
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(query.error, "Could not load the challan settings.")}
        </ScreenNotice>
      ) : (
        <ChallanTypeListsSkeleton />
      )}
    </WorkPage>
  );
}

/** One saved challan's settings, once the list has loaded. */
function LoadedChallanType({
  companyId,
  id,
  onBack,
  skeleton,
  children,
}: {
  companyId: string;
  id: string;
  onBack: () => void;
  skeleton: ReactNode;
  children: (type: ChallanTypeSetting) => ReactNode;
}) {
  const query = useChallanTypes(companyId, todayIso());
  const type = query.data?.types.find((row) => row.id === id);
  if (type) return children(type);
  if (query.isPending) return skeleton;
  return (
    <WorkPage
      id="challan-type"
      width="form"
      title="Settings"
      name="Custom challan"
      onBack={onBack}
    >
      <ScreenNotice
        tone="error"
        action={
          <Button size="sm" variant="outline" onClick={onBack}>
            Close
          </Button>
        }
      >
        {query.isError
          ? friendlyError(query.error, "Could not load this challan.")
          : "This custom challan was deleted."}
      </ScreenNotice>
    </WorkPage>
  );
}

/** Shows one challan's settings before editing. */
export function ChallanTypeDetailsPage({
  companyId,
  id,
  onBack,
  onEdit,
  onDeleted,
}: {
  companyId: string;
  id: string;
  onBack: () => void;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const access = useAccess("challans");
  const { remove, dialog } = useDeleteChallanType(companyId, onDeleted);
  return (
    <LoadedChallanType
      companyId={companyId}
      id={id}
      onBack={onBack}
      skeleton={<ChallanTypeDetailsSkeleton onBack={onBack} />}
    >
      {(type) => (
        <WorkPage
          id="challan-type-details"
          width="compact"
          view
          title="Settings"
          name={type.name}
          onBack={onBack}
          actions={
            access.edit ? (
              <Button onClick={onEdit}>
                <PencilLine aria-hidden />
                {type.ready ? "Edit" : "Set up"}
              </Button>
            ) : undefined
          }
          danger={
            access.remove && type.challanType === "custom" ? (
              <Button
                variant="destructive-outline"
                onClick={() => remove(type)}
              >
                <Trash aria-hidden />
                Delete
              </Button>
            ) : undefined
          }
        >
          {dialog}
          <RecordName>{type.name}</RecordName>
          <RecordFacts
            facts={[
              {
                label: "Next number",
                value: type.ready ? type.nextChallanNo : NOT_SET_UP,
              },
              {
                label: "Restarts every 1 April",
                value: type.ready && (type.resetOnFinancialYear ? "Yes" : "No"),
              },
              { label: "Terms", value: type.terms, wide: true },
            ]}
          />
        </WorkPage>
      )}
    </LoadedChallanType>
  );
}

/** Opens one challan's settings once the list has loaded. */
export function EditChallanTypePage({
  companyId,
  id,
  onBack,
}: {
  companyId: string;
  id: string;
  onBack: () => void;
}) {
  return (
    <LoadedChallanType
      companyId={companyId}
      id={id}
      onBack={onBack}
      skeleton={
        <ChallanTypeFormSkeleton
          editing
          fixed={isFixedChallan(id)}
          onBack={onBack}
        />
      }
    >
      {(type) => (
        <ChallanTypeForm companyId={companyId} type={type} onBack={onBack} />
      )}
    </LoadedChallanType>
  );
}

/** Adds a custom challan, edits any, or sets a fixed one up early. */
export function ChallanTypeForm({
  companyId,
  type = null,
  onBack,
}: {
  companyId: string;
  type?: ChallanTypeSetting | null;
  onBack: () => void;
}) {
  const { form, formId, first, saving, dirty } = useChallanSettings({
    companyId,
    type,
    onSaved: (name) => {
      if (name) toast.success(type ? `${name} saved` : `${name} added`);
      onBack();
    },
  });
  const { requestBack, dialog } = useDiscardGuard(dirty, onBack);
  return (
    <WorkPage
      id="challan-type"
      width="form"
      title={
        !type
          ? "Add custom challan"
          : isFixedChallan(type.id)
            ? `${first ? "Set up" : "Edit"} ${type.name}`
            : "Edit custom challan"
      }
      name={type?.name}
      onBack={requestBack}
      backDisabled={saving}
      actions={
        <LoadingButton type="submit" form={formId} loading={saving}>
          {!type ? "Add custom challan" : first ? "Save" : "Save changes"}
        </LoadingButton>
      }
    >
      {dialog}
      {form}
    </WorkPage>
  );
}
