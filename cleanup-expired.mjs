// Nettoyage des profils Pixel Messages TEST expirés (1 h).
// Le site test est relié au VRAI backend pour pouvoir écrire
// aux vrais profils Android/iPhone. Sécurité absolue : seuls
// les profils marqués test:true avec testExpiresAt dépassé
// sont supprimés. Un vrai profil (sans ces champs) n'est
// jamais supprimé, quelle que soit sa date de création.
// Lancé par GitHub Actions toutes les 5 minutes : lit
// find/index, ne traite que les entrées marquées test, puis
// supprime annuaire, alias pointant vers le profil test,
// inbox, ack, amis, stories et médias en attente du profil
// test. Les messages déjà livrés chez de vrais destinataires
// ne sont pas touchés.
const BASE = process.env.PIXEL_MESSAGES_BASE
  || 'https://prototype-alex.contact-alexlebg.workers.dev/v2/pixel-messages-93bf60873222edb8175d2c52f1dd19c5/';
const LEGACY_BASE = process.env.PIXEL_MESSAGES_LEGACY_BASE
  || 'https://mantledb.sh/v2/pixel-messages-93bf60873222edb8175d2c52f1dd19c5/';

export async function cleanupExpired(fetchFn = fetch, base = BASE, now = Date.now(), legacyBase = (base === BASE ? LEGACY_BASE : null)) {
  async function raw(baseUrl, method, key, body) {
    const resp = await fetchFn(baseUrl + key, {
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
  async function req(method, key, body) {
    if (method === 'GET') {
      let primary = null, err = null;
      try { primary = await raw(base, method, key, body); } catch (e) { err = e; }
      if (primary || !legacyBase) {
        if (err && !primary) throw err;
        return primary;
      }
      let legacy = null, legacyErr = null;
      try { legacy = await raw(legacyBase, method, key, body); }
      catch (e) { legacyErr = e; }
      if (legacyErr && (key.startsWith('dir/') || key === 'find/index')) {
        throw legacyErr; // inconnu != inexistant : aucune suppression
      }
      if (legacy) { try { await raw(base, 'POST', key, legacy); } catch {} }
      return legacy;
    }
    if (method === 'DELETE') {
      let err = null;
      try { await raw(base, method, key, body); } catch (e) { err = e; }
      if (legacyBase) { try { await raw(legacyBase, method, key, body); } catch {} }
      if (err) throw err;
      return null;
    }
    const out = await raw(base, method, key, body);
    // Index : Cloudflare seul, un index partiel ne doit jamais
    // ecraser l'index complet encore sur l'ancien serveur.
    if (legacyBase && key !== 'find/index') {
      try { await raw(legacyBase, method, key, body); } catch {}
    }
    return out;
  }
  const get = key => req('GET', key);
  const put = (key, value) => req('POST', key, value);
  const del = async key => { try { await req('DELETE', key); } catch {} };
  const isTest = entry => !!(entry && entry.test === true
    && Number(entry.testExpiresAt) > 0);
  const expired = entry => isTest(entry)
    && now >= Number(entry.testExpiresAt);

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
    try {
      const stories = await get(`stories/${pseudo}`);
      for (const item of (stories?.items || [])) {
        if (!item?.id) continue;
        const chunks = Math.min(Number(item.chunks) || 24, 24);
        for (let i = 0; i < chunks; i++) {
          media.push(`storymedia/${pseudo}/${item.id}/${i}`);
        }
        media.push(`storyviews/${pseudo}/${item.id}`);
      }
    } catch {}
    for (const key of [`inbox/${pseudo}`, `ack/${pseudo}`,
      `friends/${pseudo}`, `stories/${pseudo}`, ...media]) {
      await del(key);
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
      if (expired(entry)) {
        await del(`dir/${pseudo}`);
        return true;
      }
      return false;
    }
    if (entry.movedTo) {
      const dest = String(entry.movedTo);
      const destEntry = await get(`dir/${dest}`);
      let destCleaned = false;
      if (expired(destEntry)) {
        destCleaned = await cleanupProfile(dest, seen);
      }
      if (destCleaned || expired(entry)) {
        await deleteBoxes(pseudo);
        await del(`dir/${pseudo}`);
        return true;
      }
      return false;
    }
    if (!expired(entry)) return false;
    await deleteBoxes(pseudo);
    if (entry.phone) {
      const alias = await get(`dir/${entry.phone}`);
      if (alias && String(alias.aliasTo || '') === pseudo) {
        await del(`dir/${entry.phone}`);
      }
    }
    if (entry.movedFrom) {
      const old = String(entry.movedFrom);
      const oldEntry = await get(`dir/${old}`);
      if (oldEntry && String(oldEntry.movedTo || '') === pseudo) {
        await deleteBoxes(old);
        await del(`dir/${old}`);
      }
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
    // Entrées réelles : jamais touchées, jamais retirées.
    if (user.test !== true) {
      kept.push(user);
      continue;
    }
    const entry = await get(`dir/${pseudo}`);
    if (!entry) {
      removed.push(pseudo);
    } else if (expired(entry)
        || (entry.aliasTo && expired(await get(`dir/${entry.aliasTo}`)))
        || (entry.movedTo && expired(await get(`dir/${entry.movedTo}`)))) {
      await cleanupProfile(pseudo);
      removed.push(pseudo);
    } else {
      // Profil test pas encore expiré, ou pseudo recréé en
      // vrai profil entre-temps : on garde l'entrée d'index.
      kept.push(user);
    }
  }
  if (removed.length) await put('find/index', { v: 1, users: kept });
  return { checked: users.length, removed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = await cleanupExpired();
  console.log(`Profils vérifiés: ${result.checked}; profils test supprimés: ${result.removed.length}`);
}
