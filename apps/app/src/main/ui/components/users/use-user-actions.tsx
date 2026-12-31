/**
 * Everything a manager can do to one person, shared by the list's row menu and
 * the detail page, so both ask the same questions in the same words.
 */
import { useCallback, useRef, useState } from "react";
import {
  Ban,
  KeyRound,
  LockOpen,
  LogOut,
  MonitorSmartphone,
  PencilLine,
} from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";
import type { IssuedCode, ManagedUser } from "@kataria-syntex/shared/users";
import {
  createSignInCode,
  setUserBlocked,
  signOutUser,
} from "@/lib/users-queries";
import { useConfirm } from "@/ui/components/confirm-dialog";
import type { RegisterAction } from "@/ui/components/register-card";
import { SignInCodeDialog } from "./sign-in-code-dialog";

export function useUserActions({
  onEdit,
  onDevices,
}: {
  onEdit: (user: ManagedUser) => void;
  onDevices: (user: ManagedUser) => void;
}) {
  const { confirm, dialog } = useConfirm();
  const [issued, setIssued] = useState<{
    name: string;
    code: IssuedCode;
  } | null>(null);
  // One request at a time: a second tap must not replace the code on screen.
  const busy = useRef(false);

  const createCode = useCallback(async (user: ManagedUser) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const code = await createSignInCode(user.id);
      setIssued({ name: user.name, code });
    } catch (error) {
      toastError("Could not create a code", friendlyError(error));
    } finally {
      busy.current = false;
    }
  }, []);

  const signOutEverywhere = useCallback(
    (user: ManagedUser) => {
      void confirm({
        title: `Sign out ${user.name} everywhere?`,
        description: "Every device signs out now. They can sign in again.",
        confirmLabel: "Sign out",
        destructive: true,
        onConfirm: async () => {
          try {
            await signOutUser(user.id);
            toastSuccess(`${user.name} signed out everywhere`);
          } catch (error) {
            toastError(`Could not sign out ${user.name}`, friendlyError(error));
            throw error;
          }
        },
      });
    },
    [confirm],
  );

  const block = useCallback(
    (user: ManagedUser) => {
      void confirm({
        title: `Block ${user.name}?`,
        description:
          "They are signed out everywhere and cannot sign in until you unblock them. Their records stay.",
        confirmLabel: "Block",
        destructive: true,
        onConfirm: async () => {
          try {
            await setUserBlocked(user.id, true);
            toastSuccess(`${user.name} is blocked`);
          } catch (error) {
            toastError(`Could not block ${user.name}`, friendlyError(error));
            throw error;
          }
        },
      });
    },
    [confirm],
  );

  const unblock = useCallback(async (user: ManagedUser) => {
    try {
      await setUserBlocked(user.id, false);
      toastSuccess(`${user.name} is unblocked`);
    } catch (error) {
      toastError(`Could not unblock ${user.name}`, friendlyError(error));
    }
  }, []);

  const actionsFor = useCallback(
    (user: ManagedUser): RegisterAction[] => {
      const blocked = user.status === "disabled";
      return [
        {
          label: "Edit",
          name: `Edit ${user.name}`,
          icon: PencilLine,
          onSelect: () => onEdit(user),
        },
        ...(blocked
          ? []
          : [
              {
                label: "Create code",
                name: `Create code for ${user.name}`,
                icon: KeyRound,
                onSelect: () => void createCode(user),
              },
            ]),
        {
          label: "Devices",
          name: `Devices of ${user.name}`,
          icon: MonitorSmartphone,
          onSelect: () => onDevices(user),
        },
        ...(blocked
          ? [
              {
                label: "Unblock",
                name: `Unblock ${user.name}`,
                icon: LockOpen,
                onSelect: () => void unblock(user),
              },
            ]
          : [
              {
                label: "Sign out everywhere",
                name: `Sign out ${user.name} everywhere`,
                icon: LogOut,
                onSelect: () => signOutEverywhere(user),
              },
              {
                label: "Block",
                name: `Block ${user.name}`,
                icon: Ban,
                destructive: true,
                onSelect: () => block(user),
              },
            ]),
      ];
    },
    [block, createCode, onDevices, onEdit, signOutEverywhere, unblock],
  );

  return {
    actionsFor,
    createCode,
    signOutEverywhere,
    block,
    unblock,
    /** Render once inside the page: confirmations and the code. */
    dialogs: (
      <>
        {dialog}
        {issued && (
          <SignInCodeDialog
            name={issued.name}
            issued={issued.code}
            onClose={() => setIssued(null)}
          />
        )}
      </>
    ),
  };
}
