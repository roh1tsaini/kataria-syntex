import { preload } from "react-dom";
import { cn } from "@kataria-syntex/shared/cn";
import { type YarnProduct } from "@kataria-syntex/shared/products";
import { productImages } from "@/content/product-images";

/**
 * A full-colour product photo (design.md Section 2.8) with intrinsic size,
 * a smaller copy for narrow layouts and lazy loading. Only the leading
 * above-the-fold photo on a page passes `priority`.
 */
export function ProductImage({
  product,
  sizes,
  priority = false,
  className,
}: {
  product: Pick<YarnProduct, "image" | "imageAlt">;
  sizes: string;
  priority?: boolean;
  className?: string;
}) {
  const asset = productImages[product.image];
  const srcSet =
    asset?.small &&
    `${asset.small.src} ${asset.small.width}w, ${product.image} ${asset.width}w`;

  if (priority)
    preload(product.image, {
      as: "image",
      fetchPriority: "high",
      ...(srcSet && { imageSrcSet: srcSet, imageSizes: sizes }),
    });

  return (
    // Static export: next/image would serve the same file without srcset.
    // eslint-disable-next-line @next/next/no-img-element -- plain img keeps the responsive srcset
    <img
      src={product.image}
      srcSet={srcSet || undefined}
      sizes={srcSet ? sizes : undefined}
      width={asset?.width}
      height={asset?.height}
      alt={product.imageAlt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      className={cn(
        className,
        asset?.contain && "object-contain",
        asset?.anchorBottom && "object-bottom",
      )}
    />
  );
}
