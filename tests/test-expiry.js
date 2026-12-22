'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const PM = require('../crypto.js');

function mockMantle() {
  const store = new Map();
  const fetchFn = async (url, opts) => {
    const key = decodeURIComponent(url.split('?')[0].replace('https://mock/', ''));
    if (opts.method === 'GET') {
      return store.has(key)
        ? { status: 200, text: async () => store.get(key) }
        : { status: 404, text: async () => 'not found' };
    }
    if (opts.method === 'DELETE') {
      store.delete(key);
      return { status: 200, text: async () => 'ok' };
    }
    store.set(key, opts.body);
    return { status: 200, text: async () => 'ok' };
  };
  fetchFn.store = store;
  return fetchFn;
}
function memStorage() {
  const m = new Map();
  return {
    get: k => (m.has(k) ? m.get(k) : null),
    set: (k, v) => m.set(k, v),
    remove: k => m.delete(k),
  };
}
function expire(fetchFn, pseudo) {
  const entry = JSON.parse(fetchFn.store.get(`dir/${pseudo}`));
  entry.created = Date.now() - PM.TEST_TTL_MS - 1000;
  entry.testExpiresAt = Date.now() - 1000;
  fetchFn.store.set(`dir/${pseudo}`, JSON.stringify(entry));
  return entry;
}

(async () => {
  assert.strictEqual(PM.TEST_TTL_MS, 3600000);
  assert.ok(PM.TEST_BASE.includes('pixel-messages-test-'));

  const fetchFn = mockMantle();
  const alice = PM.createClient(memStorage(), fetchFn, 'https://mock/');
  const bob = PM.createClient(memStorage(), fetchFn, 'https://mock/');
  const before = Date.now();
  await alice.register('alice.test', '123456', 'Alice Test');
  await bob.register('bob.test', '654321', 'Bob Test');
  const aliceEntry = JSON.parse(fetchFn.store.get('dir/alice.test'));
  assert.ok(aliceEntry.testExpiresAt >= before + PM.TEST_TTL_MS - 1000);
  assert.ok(aliceEntry.testExpiresAt <= Date.now() + PM.TEST_TTL_MS + 1000);
  assert.ok(fetchFn.store.get('find/index').includes('alice.test'));
  console.log('OK création avec expiration +1 h et index test');

  await alice.sendMessage('bob.test', 'msg-1', 'salut test', Date.now());
  await alice.sendFriendRequest('bob.test');
  assert.ok(fetchFn.store.get('inbox/bob.test').includes('msg-1'));
  assert.ok(fetchFn.store.get('friends/bob.test'));
  fetchFn.store.set('ack/alice.test', JSON.stringify({ ids: ['x'] }));
  fetchFn.store.set('inbox/alice.test', JSON.stringify({ v: 1, msgs: [{ id: 'msg-media', from: 'bob.test', dev: 'dev' }] }));
  fetchFn.store.set('media/alice.test/msg-media/dev/0', JSON.stringify({ chunk: 1 }));

  expire(fetchFn, 'alice.test');
  const found = await bob.searchProfiles('alice.test');
  assert.deepStrictEqual(found, []);
  for (const key of [
    'dir/alice.test', 'inbox/alice.test', 'ack/alice.test',
    'friends/alice.test', 'media/alice.test/msg-media/dev/0',
    'inbox/bob.test', 'friends/bob.test',
  ]) {
    assert.ok(!fetchFn.store.has(key), `${key} devrait être supprimé`);
  }
  assert.ok(!fetchFn.store.get('find/index').includes('alice.test'));
  console.log('OK expiration: annuaire, boîtes, amis, médias et copies envoyées supprimés');

  const alice2 = PM.createClient(memStorage(), fetchFn, 'https://mock/');
  await alice2.register('alice.test', '111111', 'Nouvelle Alice');
  assert.strictEqual(alice2.myPseudo(), 'alice.test');
  console.log('OK pseudo réutilisable après expiration');

  expire(fetchFn, 'bob.test');
  const bob2 = PM.createClient(memStorage(), fetchFn, 'https://mock/');
  await assert.rejects(() => bob2.login('bob.test', '654321'), /expiré après 1 heure/);
  assert.ok(!fetchFn.store.has('dir/bob.test'));
  await bob2.register('bob.test', '222222');
  console.log('OK connexion expirée refusée, profil supprimé puis recréable');

  // Nettoyage planifié (GitHub Actions) sur find/index.
  const { cleanupExpired } = await import('../cleanup-expired.mjs');
  expire(fetchFn, 'alice.test');
  const result = await cleanupExpired(fetchFn, 'https://mock/', Date.now());
  assert.ok(result.removed.includes('alice.test'));
  assert.ok(!fetchFn.store.has('dir/alice.test'));
  assert.ok(!fetchFn.store.get('find/index').includes('alice.test'));
  console.log('OK cleanup-expired.mjs supprime les profils expirés indexés');

  const root = path.join(__dirname, '..');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(app.includes("localStorage.getItem('pmtest_' + k)"));
  assert.ok(app.includes('ce profil sera supprimé dans'));
  assert.ok(index.includes('id="testBanner"'));
  assert.ok(sw.includes('pixel-messages-test-v1'));
  console.log('OK bandeau compte à rebours, stockage local isolé, cache test');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
