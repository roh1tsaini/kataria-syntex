export type OwnerSecurityAction = {
  path: string;
  method: "POST" | "PATCH" | "DELETE" | "PUT";
  body?: unknown;
  done?: (result: unknown) => void;
  failed?: (error: unknown) => void;
};

export type ExecuteOwnerSecurityAction = (
  action: OwnerSecurityAction,
) => Promise<void>;
