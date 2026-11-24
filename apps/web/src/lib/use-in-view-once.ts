import { useEffect, useRef, type RefObject } from "react";

type ObserverPool = {
  observer: IntersectionObserver;
  callbacks: WeakMap<Element, () => void>;
  count: number;
};

const pools = new Map<string, ObserverPool>();

/**
 * Calls onIntersect the first time the element enters the viewport, then
 * stops observing. The callback is kept in a ref so callers can pass inline
 * closures without re-subscribing the observer.
 */
export function useInViewOnce(
  ref: RefObject<Element | null>,
  onIntersect: () => void,
  { threshold, rootMargin }: { threshold: number; rootMargin?: string },
): void {
  const cbRef = useRef(onIntersect);
  useEffect(() => {
    cbRef.current = onIntersect;
  });

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const key = JSON.stringify([rootMargin ?? "0px", threshold]);
    let pool = pools.get(key);
    if (!pool) {
      const callbacks = new WeakMap<Element, () => void>();
      const created: ObserverPool = {
        callbacks,
        count: 0,
        observer: new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              const callback = callbacks.get(entry.target);
              if (!callback) continue;
              callbacks.delete(entry.target);
              created.observer.unobserve(entry.target);
              created.count -= 1;
              if (created.count === 0) {
                created.observer.disconnect();
                pools.delete(key);
              }
              callback();
            }
          },
          { threshold, rootMargin },
        ),
      };
      pool = created;
      pools.set(key, pool);
    }
    const current = pool;
    current.callbacks.set(node, () => cbRef.current());
    current.count += 1;
    current.observer.observe(node);
    return () => {
      if (!current.callbacks.has(node)) return;
      current.callbacks.delete(node);
      current.observer.unobserve(node);
      current.count -= 1;
      if (current.count === 0) {
        current.observer.disconnect();
        pools.delete(key);
      }
    };
  }, [ref, threshold, rootMargin]);
}
