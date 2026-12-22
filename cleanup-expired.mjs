// Nettoyage des profils Pixel Messages TEST expirés (1 h).
// Lancé par GitHub Actions toutes les 5 minutes dans le dépôt du
// site test. Il lit find/index (profils test publiés à la création),
// puis supprime annuaire, alias, inbox, ack, amis, médias en
// attente et copies envoyées suivies dans testBoxes.
// Aucun accès au namespace du vrai Pixel Messages.
const BASE = process.env.PIXEL_MESSAGES_TEST_BASE
  || 'https://mantledb.sh/v2/pixel-messages-test-8313827cb244ff9c6cdaf7f52b1c2faf/';
const TTL = 60 * 60 * 1000;

export async function cleanupExpired(fetchFn = fetch, base = BASE, now = Date.now()) {
  async function req(method, key, body) {
    const resp = await fetchFn(base + key, {
      method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body == null ? undefined : JSON.stringify(body),
    });
    if (resp.status === 404) return null;
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`${method} ${key}: HTTP ${resp.status}`);
    }
    const text = await resp.text();
    return method === 'GET' && text ? JSON.parse(text) : null;
  }
  const get = key => req('GET', key);
  const put = (key, value) => req('POST', key, value);
  const del = async key => { try { await req('DELETE', key); } catch {} };
  const expiresAt = entry => entry
    ? (Number(entry.testExpiresAt) || (Number(entry.created) ? Number(entry.created) + TTL : 0))
    : 0;
  const expired = entry => expiresAt(entry) > 0 && now >= expiresAt(entry);

  async function deleteBoxes(pseudo) {
    const media = [];
    try {
      const box = await get(`inbox/${pseudo}`);
      for (const m of (box?.msgs || [])) {
        if (!m?.id) continue;
        for (let i = 0; i < 8; i++) {
          media.push(`media/${pseudo}/${m.id}/${i}`);
          if (m.dev) media.push(`media/${pseudo}/${m.id}/${m.dev}/${i}`);
        }
      }
    } catch {}
    for (const key of [`inbox/${pseudo}`, `ack/${pseudo}`, `friends/${pseudo}`, ...media]) {
      await del(key);
    }
  }
  async function purgeSent(pseudo, entry) {
    for (const dest of (entry?.testBoxes || [])) {
      if (!dest || dest === pseudo) continue;
      for (const [kind, field] of [['inbox', 'msgs'], ['friends', 'reqs']]) {
        try {
          const box = await get(`${kind}/${dest}`);
          const items = box?.[field] || [];
          const kept = items.filter(m => !m || m.from !== pseudo);
          if (kept.length !== items.length) {
            if (kept.length) await put(`${kind}/${dest}`, { v: 1, [field]: kept });
            else await del(`${kind}/${dest}`);
          }
        } catch {}
      }
    }
  }
  async function cleanupProfile(pseudo, seen = new Set()) {
    if (!pseudo || seen.has(pseudo)) return false;
    seen.add(pseudo);
    const entry = await get(`dir/${pseudo}`);
    if (!entry) return false;
    if (entry.aliasTo) {
      const target = String(entry.aliasTo);
      const targetEntry = await get(`dir/${target}`);
      if (expired(targetEntry)) {
        await cleanupProfile(target, seen);
        await del(`dir/${pseudo}`);
        return true;
      }
      return false;
    }
    if (entry.movedTo) {
      const dest = String(entry.movedTo);
      const destEntry = await get(`dir/${dest}`);
      if (expired(entry) || expired(destEntry)) {
        if (destEntry) await cleanupProfile(dest, seen);
        await deleteBoxes(pseudo);
        await del(`dir/${pseudo}`);
        return true;
      }
      return false;
    }
    if (!expired(entry)) return false;
    await purgeSent(pseudo, entry);
    await deleteBoxes(pseudo);
    if (entry.phone) await del(`dir/${entry.phone}`);
    if (entry.movedFrom) {
      await deleteBoxes(String(entry.movedFrom));
      await del(`dir/${entry.movedFrom}`);
    }
    await del(`dir/${pseudo}`);
    return true;
  }

  const index = await get('find/index');
  const users = index?.users || [];
  const kept = [];
  const removed = [];
  for (const user of users) {
    const pseudo = user?.p;
    if (!pseudo) continue;
    const entry = await get(`dir/${pseudo}`);
    if (!entry || expired(entry) || (user.exp && now >= Number(user.exp))) {
      if (entry) await cleanupProfile(pseudo);
      removed.push(pseudo);
    } else {
      kept.push(user);
    }
  }
  if (removed.length) await put('find/index', { v: 1, users: kept });
  return { checked: users.length, removed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = await cleanupExpired();
  console.log(`Profils test vérifiés: ${result.checked}; supprimés: ${result.removed.length}`);
}
