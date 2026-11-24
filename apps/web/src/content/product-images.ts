/**
 * Intrinsic sizes of the static product photos in public/images, with an
 * optional smaller copy for narrow layouts. Keys match `YarnProduct.image`.
 */
export type ProductImageAsset = {
  width: number;
  height: number;
  small?: { src: string; width: number };
  /** Show the whole photo (plain white backdrop) instead of cropping it. */
  contain?: boolean;
  /** Keep the lower part when a wide frame crops the photo (yarn, not plant). */
  anchorBottom?: boolean;
};

export const productImages: Record<string, ProductImageAsset> = {
  "/images/cotton-yarn.webp": {
    width: 832,
    height: 624,
    small: { src: "/images/cotton-yarn-640.webp", width: 640 },
  },
  "/images/polyester-yarn.webp": {
    width: 597,
    height: 448,
    anchorBottom: true,
  },
  "/images/dyed-yarn.webp": {
    width: 1024,
    height: 1024,
    small: { src: "/images/dyed-yarn-640.webp", width: 640 },
    contain: true,
  },
};
