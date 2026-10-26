import { cn } from "@/ui/lib/cn";

type VariantMap = Record<string, Record<string, string>>;
export type StyleVariants<T> = T extends (props?: infer Props) => string
  ? Omit<NonNullable<Props>, "className">
  : never;

export function styleVariants<const Variants extends VariantMap>(
  base: string,
  config: {
    variants: Variants;
    defaultVariants: { [Key in keyof Variants]?: keyof Variants[Key] };
  },
) {
  type Props = { [Key in keyof Variants]?: keyof Variants[Key] | null } & {
    className?: Parameters<typeof cn>[number];
  };
  return (props?: Props): string =>
    cn(
      base,
      (Object.keys(config.variants) as (keyof Variants)[]).map((key) => {
        const value =
          props?.[key] === undefined ? config.defaultVariants[key] : props[key];
        return value === null || value === undefined
          ? undefined
          : config.variants[key][String(value)];
      }),
      props?.className,
    );
}
