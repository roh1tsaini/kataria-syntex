import { Suspense, useState } from "react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { ChallanTypeSetting } from "@kataria-syntex/shared/challan-core";
import {
  preferredChallanKind,
  preferredChallanType,
  useChallanTypeChoices,
  workFormForChallanType,
} from "@/lib/challan-types";
import { lazyRoute } from "@/lib/lazy-route";
import { useAccess } from "@/ui/hooks/use-access";
import type { ChallanHandoff } from "@/ui/lib/challan-handoff";
import { JobWorkForm } from "./job-lots/job-work-layers";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { todayIso } from "@/ui/lib/date-iso";
import { LazyLoadBoundary } from "./ui/lazy-boundary";
import {
  ChallanTypeFormSkeleton,
  FormLayerSkeleton,
} from "./work-layer-skeleton";
import { WorkPage } from "./work-page";

export const ChallanForm = lazyRoute(() =>
  import("./challan-form").then((module) => ({ default: module.ChallanForm })),
);
export const ChallanTypesPage = lazyRoute(() =>
  import("./challan-types").then((module) => ({
    default: module.ChallanTypesPage,
  })),
);
export const ChallanTypeDetailsPage = lazyRoute(() =>
  import("./challan-types").then((module) => ({
    default: module.ChallanTypeDetailsPage,
  })),
);
export const EditChallanTypePage = lazyRoute(() =>
  import("./challan-types").then((module) => ({
    default: module.EditChallanTypePage,
  })),
);
export const ChallanTypeForm = lazyRoute(() =>
  import("./challan-types").then((module) => ({
    default: module.ChallanTypeForm,
  })),
);

/**
 * One New challan for every type. It opens on the type last used, and picking
 * another type in the form swaps to the form that type needs. A firm with no
 * fitting type sets one up first, right here.
 */
export function NewChallan({
  companyId,
  handoff,
  onBack,
  onSaved,
  onPrintSaved,
}: {
  companyId: string;
  handoff: ChallanHandoff | null;
  onBack: () => void;
  onSaved: (savedTypeId?: string) => void;
  onPrintSaved: (id: string) => void;
}) {
  const { query, types } = useChallanTypeChoices(companyId, todayIso());
  const canSetUp = useAccess("challans").edit;
  const [pickedId, setPickedId] = useState<string | null>(null);
  // Held for the form's whole life: a refetch must not swap the form away.
  const [opened, setOpened] = useState<ChallanTypeSetting | null>(null);

  const use = handoff?.use ?? null;
  const linked = Boolean(handoff?.rowIds.length || handoff?.redye.length);
  const type =
    (pickedId ? types.find((row) => row.id === pickedId) : null) ??
    opened ??
    preferredChallanType(companyId, types, use);
  if (type && opened?.id !== type.id) setOpened(type);

  const loading = (
    <FormLayerSkeleton
      form={workFormForChallanType(
        type?.challanType ?? use ?? preferredChallanKind(companyId, use),
      )}
      title="New challan"
      nextNumber={type?.nextChallanNo}
      onBack={onBack}
    />
  );
  const failed = (message: string, retry?: () => void) => (
    <WorkPage id="challan-error" title="New challan" onBack={onBack}>
      <ScreenNotice
        tone="error"
        action={
          <Button size="sm" variant="outline" onClick={retry ?? onBack}>
            {retry ? "Try again" : "Close"}
          </Button>
        }
      >
        {message}
      </ScreenNotice>
    </WorkPage>
  );

  if (!type) {
    if (query.isPending || query.isPlaceholderData) return loading;
    if (query.isError)
      return failed(
        friendlyError(query.error, "Could not load challan types."),
        () => void query.refetch(),
      );
    if (!canSetUp)
      return failed(
        "No challan type is set up yet. Ask someone who can edit Challans to add one.",
      );
    return (
      <LazyLoadBoundary
        fallback={failed("This page could not load. Close it and try again.")}
      >
        <Suspense
          fallback={<ChallanTypeFormSkeleton first use={use} onBack={onBack} />}
        >
          <ChallanTypeForm
            companyId={companyId}
            first
            use={use}
            onBack={onBack}
            onSaved={setPickedId}
          />
        </Suspense>
      </LazyLoadBoundary>
    );
  }

  // Orders and rejected cones only fit the kind of challan they came for.
  const onSwitchType = linked ? undefined : setPickedId;
  return (
    <LazyLoadBoundary
      fallback={failed("This form could not load. Close it and try again.")}
    >
      <Suspense fallback={loading}>
        {type.challanType === "job_work" ? (
          <JobWorkForm
            companyId={companyId}
            typeId={type.id}
            orderRowIds={handoff?.rowIds}
            redyeSelections={handoff?.redye}
            onBack={onBack}
            onSaved={(_id, savedTypeId) => onSaved(savedTypeId)}
            onSwitchType={onSwitchType}
          />
        ) : (
          <ChallanForm
            companyId={companyId}
            initialDraft={null}
            startType={type}
            prefillRowIds={handoff?.rowIds}
            onBack={onBack}
            onSaved={onSaved}
            onPrintSaved={onPrintSaved}
            onSwitchType={onSwitchType}
          />
        )}
      </Suspense>
    </LazyLoadBoundary>
  );
}
