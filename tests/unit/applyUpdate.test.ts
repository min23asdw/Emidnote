import { describe, expect, it, vi } from 'vitest';
import { applyUpdate, TAKE_OVER_MS, type UpdateDeps } from '@/app/applyUpdate';

/** A fake page: `took` says what each wait resolves to, in order. */
function setup(opts: { took: boolean[]; waiting?: boolean; updateRejects?: boolean }) {
  const postMessage = vi.fn();
  const waits: number[] = [];
  const took = [...opts.took];
  const reg = {
    update: vi.fn(() => (opts.updateRejects ? Promise.reject(new Error('offline')) : Promise.resolve(undefined))),
    waiting: opts.waiting ? ({ postMessage } as unknown as ServiceWorker) : null,
  };
  const deps: UpdateDeps = {
    send: vi.fn(async () => undefined),
    registration: () => reg as unknown as ServiceWorkerRegistration,
    tookOver: vi.fn(async (ms: number) => {
      waits.push(ms);
      return took.shift() ?? false;
    }),
    reload: vi.fn(),
  };
  return { deps, reg, postMessage, waits };
}

describe('applyUpdate (the Update button)', () => {
  it('reloads once the new worker took over, without nudging anything', async () => {
    const t = setup({ took: [true], waiting: true });
    await applyUpdate(t.deps);
    expect(t.deps.send).toHaveBeenCalledTimes(1);
    expect(t.reg.update).not.toHaveBeenCalled();
    expect(t.postMessage).not.toHaveBeenCalled();
    expect(t.deps.reload).toHaveBeenCalledTimes(1);
  });

  it('starts waiting before it asks, so a fast takeover is not missed', async () => {
    const order: string[] = [];
    const t = setup({ took: [true] });
    t.deps.tookOver = vi.fn(async () => (order.push('wait'), true));
    t.deps.send = vi.fn(async () => void order.push('send'));
    await applyUpdate(t.deps);
    expect(order).toEqual(['wait', 'send']);
  });

  it('asks again when the first message got no answer and a worker is still waiting, then reloads', async () => {
    const t = setup({ took: [false, true], waiting: true });
    await applyUpdate(t.deps);
    expect(t.waits[0]).toBe(TAKE_OVER_MS);
    expect(t.reg.update).toHaveBeenCalledTimes(1);
    expect(t.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(t.deps.reload).toHaveBeenCalledTimes(1);
  });

  it('reloads on its own when no worker is waiting (the message had nowhere to go)', async () => {
    const t = setup({ took: [false], waiting: false });
    await applyUpdate(t.deps);
    expect(t.postMessage).not.toHaveBeenCalled();
    expect(t.deps.reload).toHaveBeenCalledTimes(1);
  });

  it('still reloads when checking for a newer worker fails (offline)', async () => {
    const t = setup({ took: [false], waiting: false, updateRejects: true });
    await expect(applyUpdate(t.deps)).resolves.toBeUndefined();
    expect(t.deps.reload).toHaveBeenCalledTimes(1);
  });

  it('still reloads when the page has no registration yet', async () => {
    const t = setup({ took: [false] });
    t.deps.registration = () => undefined;
    await applyUpdate(t.deps);
    expect(t.deps.reload).toHaveBeenCalledTimes(1);
  });
});
