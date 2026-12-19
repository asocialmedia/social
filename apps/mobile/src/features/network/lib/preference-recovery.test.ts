import { expect, mock, test } from "bun:test";

import { recoverPreferences } from "./preference-recovery";

test.each([true, false])(
  "reconnect waits for the pending preference request and rechecks eligibility (%s)",
  async (eligible) => {
    const pending = Promise.withResolvers<undefined>();
    const refresh = mock(() => Promise.resolve());
    let needed = true;
    const result = recoverPreferences(pending.promise, () => needed, refresh);
    expect(refresh).not.toHaveBeenCalled();
    needed = eligible;
    pending.resolve(undefined);
    await result;
    expect(refresh).toHaveBeenCalledTimes(eligible ? 1 : 0);
  }
);
