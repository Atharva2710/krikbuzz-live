import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { transaction } from '../../apps/api/store.js';

function connection() {
  const client = Object.assign(new EventEmitter(), {
    query: vi.fn().mockResolvedValue(undefined),
    release: vi.fn(),
  });
  return { client, pool: { connect: async () => client } };
}

it('evicts a checked-out connection when PostgreSQL disconnects between statements', async () => {
  const { client, pool } = connection();
  const failure = new Error('Connection terminated unexpectedly');
  await expect(transaction(pool, async () => {
    client.emit('error', failure);
  })).rejects.toBe(failure);
  expect(client.query.mock.calls).toEqual([['BEGIN']]);
  expect(client.release).toHaveBeenCalledWith(failure);
  expect(client.listenerCount('error')).toBe(0);
});

it('preserves a transaction error if rollback also fails', async () => {
  const { client, pool } = connection();
  const failure = new Error('Original query failed');
  const rollbackFailure = new Error('Rollback connection failure');
  client.query.mockResolvedValueOnce(undefined).mockRejectedValueOnce(rollbackFailure);
  await expect(transaction(pool, async () => { throw failure; })).rejects.toBe(failure);
  expect(client.query.mock.calls).toEqual([['BEGIN'], ['ROLLBACK']]);
  expect(client.release).toHaveBeenCalledWith(rollbackFailure);
});
