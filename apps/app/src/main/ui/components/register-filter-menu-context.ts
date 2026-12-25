import { createContext, type ComponentType } from "react";

/** Props a wide filter menu field takes from its register. */
export type RegisterFilterMenuFieldProps<Value extends string = string> = {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
  period?: boolean;
};

/**
 * The loaded filter menu provides its own field component to the register's
 * filter children, so the fields render synchronously with the menu instead of
 * suspending inside it. The context lives in this tiny module so the register
 * toolbar never imports the overlay menu family.
 */
export const RegisterFilterMenuFieldContext =
  createContext<ComponentType<RegisterFilterMenuFieldProps> | null>(null);
