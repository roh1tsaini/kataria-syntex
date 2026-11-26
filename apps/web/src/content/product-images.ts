/**
 * Intrinsic sizes of the static product photos in public/images, with an
 * optional smaller copy for narrow layouts. Keys match `YarnProduct.image`.
 */
type ProductImageAsset = {
  width: number;
  height: number;
  small?: { src: string; width: number };
  /** Show the whole photo (plain white backdrop) instead of cropping it. */
  contain?: boolean;
  /** Keep the lower part when a wide frame crops the photo (yarn, not plant). */
  anchorBottom?: boolean;
};

export const productImages: Record<string, ProductImageAsset> = {
  "/images/yarn-cones.webp": {
    width: 832,
    height: 624,
    small: { src: "/images/yarn-cones-640.webp", width: 640 },
  },
  "/images/dyed-cones.webp": {
    width: 597,
    height: 448,
    anchorBottom: true,
  },
  "/images/yarn-cone.webp": {
    width: 1024,
    height: 1024,
    small: { src: "/images/yarn-cone-640.webp", width: 640 },
    contain: true,
  },
};
