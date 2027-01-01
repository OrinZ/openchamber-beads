import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { KeyedQueue } from '../src/service/queue.ts';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('KeyedQueue', () => {
  it('serializes tasks sharing the same key in FIFO order', async () => {
    const queue = new KeyedQueue();
    const events: string[] = [];

    const p1 = queue.enqueue('db-a', async () => {
      events.push('a1-start');
      await delay(30);
      events.push('a1-end');
      return 1;
    });
    const p2 = queue.enqueue('db-a', async () => {
      events.push('a2-start');
      await delay(5);
      events.push('a2-end');
      return 2;
    });

    const results = await Promise.all([p1, p2]);
    assert.deepEqual(results, [1, 2]);
    assert.deepEqual(events, ['a1-start', 'a1-end', 'a2-start', 'a2-end']);
    assert.equal(queue.activeCount, 0);
  });

  it('allows distinct keys to execute concurrently', async () => {
    const queue = new KeyedQueue();
    let bothInside = false;
    let inA = false;

    const pA = queue.enqueue('db-a', async () => {
      inA = true;
      await delay(40);
      inA = false;
    });
    const pB = queue.enqueue('db-b', async () => {
      await delay(10);
      bothInside = inA;
    });

    await Promise.all([pA, pB]);
    assert.equal(bothInside, true);
  });

  it('recovers cleanly when an earlier task rejects', async () => {
    const queue = new KeyedQueue();

    await assert.rejects(
      queue.enqueue('db-err', async () => {
        throw new Error('boom');
      }),
      /boom/,
    );

    const next = await queue.enqueue('db-err', async () => 'recovered');
    assert.equal(next, 'recovered');
    assert.equal(queue.activeCount, 0);
  });
});
