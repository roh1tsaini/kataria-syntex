/**
 * A deferred a route handler can await, so a test keeps one request pending
 * until it calls `release` and then checks what the page showed meanwhile.
 */
export function hold() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
