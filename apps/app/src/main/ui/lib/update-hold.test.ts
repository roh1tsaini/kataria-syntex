import { expect, test } from "bun:test";
import { createUpdateHold } from "./update-hold";

test("a waiting update holds while any form or save is open, and says so once", () => {
  const calls: boolean[] = [];
  let busy = false;
  const hold = createUpdateHold({ busy: () => busy }, (held) => {
    calls.push(held);
    return Promise.resolve();
  });
  const releaseOrder = hold.retain({});
  const releaseChallan = hold.retain({});
  expect(calls).toEqual([true]);

  // One form closing is not enough while the other still has changes.
  releaseOrder();
  expect(calls).toEqual([true]);

  // The form closed into a save that has not answered yet.
  busy = true;
  releaseChallan();
  expect(calls).toEqual([true]);
  busy = false;
  hold.sync();
  expect(calls).toEqual([true, false]);
});
