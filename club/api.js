// Capa única para hablar con la base de datos.
// Con Supabase configurado usa las funciones seguras club_*; si no, un MODO DEMO local
// que imita las mismas reglas para poder probar en un solo teléfono.
(function () {
  const cfg = window.CLUB_CONFIG || {};
  const demo = !(cfg.url && cfg.key);
  let sb = null;
  if (!demo) sb = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, storageKey: 'club-auth' } });

  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2));

  async function rpc(fn, args) {
    if (demo) return Demo.rpc(fn, args || {});
    const { data, error } = await sb.rpc(fn, args || {});
    if (error) throw new Error(friendly(error.message));
    return data;
  }
  function friendly(m) {
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sin conexión. Revisa el internet e intenta de nuevo.';
    if (/JWT|token is expired/i.test(m)) return 'Tu sesión venció. Vuelve a entrar.';
    return m;
  }

  // -------------------------------------------------------------- sesión de empleados
  const auth = {
    async user() {
      if (demo) return Demo.user();
      const { data } = await sb.auth.getSession();
      return data.session ? { email: data.session.user.email } : null;
    },
    async signIn(email, password) {
      if (demo) return Demo.signIn(email);
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error(/Invalid login/i.test(error.message) ? 'Correo o contraseña incorrectos.' : friendly(error.message));
    },
    async signUp(email, password) {
      if (demo) return Demo.signIn(email);
      if ((password || '').length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) throw new Error(/registered/i.test(error.message) ? 'Ese correo ya tiene cuenta. Toca "Entrar".' : friendly(error.message));
      if (!data.session) throw new Error('Cuenta creada. Revisa tu correo para confirmarla y luego entra.');
    },
    async signOut() { if (demo) return Demo.signOut(); await sb.auth.signOut(); },
  };

  // -------------------------------------------------------------- MODO DEMO (solo este teléfono)
  const Demo = (() => {
    const K = 'club-demo-db-v1';
    const load = () => { try { return JSON.parse(localStorage.getItem(K)) || null; } catch { return null; } };
    let db = load() || { seq: 1, businesses: { rolens: { slug: 'rolens', name: "Rolen's Burger", goal: 8, reward: 'Una hamburguesa clásica gratis', approved: false, notice: null, cooldown_min: 3, max_per_day: 3,
      brand: { colors: { bg: '#0b0a0c', accent: '#ffc93c', ink: '#fff7ec' }, font: 'Yellowtail', flag: 've', tagline: 'Sabor venezolano en Orlando', instagram: 'rolens_burgers', home: '../../rolens/' } } },
      cards: {}, events: [], staff: {}, me: null };
    const save = () => { try { localStorage.setItem(K, JSON.stringify(db)); } catch {} };
    const err = m => { throw new Error(m); };
    const pub = b => b && ({ slug: b.slug, name: b.name, brand: b.brand, goal: b.goal, reward: b.reward, approved: b.approved, notice: b.notice });
    const biz = slug => { const me = db.staff[db.me]; if (!me) err('No tienes permiso. Pide al dueño que te agregue como empleado.');
      const b = db.businesses[me.role === 'superadmin' ? slug || 'rolens' : me.slug]; if (!b) err('Negocio no encontrado.'); return b; };
    const nyDay = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const cardJson = (c, b, full) => ({ token: c.token, stamps: c.stamps, goal: b.goal, cycle: c.cycle, total_stamps: c.total_stamps, total_redeems: c.total_redeems,
      last_stamp_at: c.last_stamp_at, since: c.created_at, name: c.name, phone: full ? c.phone : null, ready: c.stamps >= b.goal,
      history: db.events.filter(e => e.token === c.token && !e.undone && (e.type === 'stamp' || e.type === 'redeem')).slice(-8).reverse().map(e => ({ type: e.type, at: e.at, stamps: e.stamps })) });
    const addEv = (c, b, type, extra) => { const e = Object.assign({ id: db.seq++, slug: b.slug, token: c.token, type, at: new Date().toISOString(), stamps: c.stamps, cycle: c.cycle, undone: false, by: db.me }, extra); db.events.push(e); return e; };
    const lock = c => { const b = biz(); return b; };
    const own = (c, b) => { if (!c) err('Tarjeta no encontrada.'); if (c.slug !== b.slug) err('Esta tarjeta es de otro negocio.'); };
    const F = {
      club_business: a => pub(db.businesses[a.p_slug]) || null,
      club_enroll: a => { const b = db.businesses[a.p_slug] || err('Negocio no encontrado.');
        const nm = (a.p_name || '').replace(/\s+/g, ' ').trim(); if (nm.length < 2 || nm.length > 40) err('Escribe tu nombre (2 a 40 letras).');
        const ph = (a.p_phone || '').replace(/[^0-9+]/g, '') || null; if (ph && (ph.length < 7 || ph.length > 16)) err('Revisa el número de teléfono.');
        const token = uuid().replace(/-/g, '').slice(0, 24); const c = { token, slug: b.slug, name: nm, phone: ph, stamps: 0, cycle: 1, total_stamps: 0, total_redeems: 0, last_stamp_at: null, created_at: new Date().toISOString() };
        db.cards[token] = c; addEv(c, b, 'enroll', { by: null }); return { token }; },
      club_card: a => { const c = db.cards[a.p_token]; if (!c) return null; const b = db.businesses[c.slug]; return Object.assign(cardJson(c, b, false), { business: pub(b) }); },
      club_me: () => { const m = db.staff[db.me]; if (!m) return { role: null, can_claim: !Object.values(db.staff).some(s => s.role === 'superadmin') };
        const b = db.businesses[m.slug]; return { role: m.role, name: m.name, business: b ? Object.assign(pub(b), { cooldown_min: b.cooldown_min, max_per_day: b.max_per_day }) : null }; },
      club_claim_superadmin: () => { if (Object.values(db.staff).some(s => s.role === 'superadmin')) err('Ya hay un administrador.'); db.staff[db.me] = { email: db.me, role: 'superadmin', name: 'Administrador', slug: null, active: true }; return F.club_me(); },
      club_lookup: a => { const b = biz(a.p_slug), c = db.cards[a.p_token]; own(c, b); return cardJson(c, b, true); },
      club_find: a => { const b = biz(a.p_slug), q = (a.p_q || '').trim().toLowerCase(), d = q.replace(/\D/g, ''); if (q.length < 2) return [];
        return Object.values(db.cards).filter(c => c.slug === b.slug && (c.name.toLowerCase().includes(q) || (d && c.phone && c.phone.includes(d)))).slice(0, 12).map(c => ({ token: c.token, name: c.name, phone: c.phone, stamps: c.stamps, goal: b.goal })); },
      club_stamp: a => { const b = biz(a.p_slug); const prev = db.events.find(e => e.idem === a.p_idem);
        if (prev) { if (prev.slug !== b.slug) err('Código de operación no válido.'); return { ok: true, repeated: true, event_id: prev.id, card: cardJson(db.cards[prev.token], b, true) }; }
        const c = db.cards[a.p_token]; own(c, b); if (c.stamps >= b.goal) err('La tarjeta ya está completa. Primero canjea el premio.');
        const today = db.events.filter(e => e.token === c.token && e.type === 'stamp' && !e.undone && nyDay(e.at) === nyDay(Date.now())).length;
        if (today >= b.max_per_day) err(`Esta tarjeta ya recibió ${today} sellos hoy (máximo del negocio).`);
        const mins = c.last_stamp_at ? (Date.now() - Date.parse(c.last_stamp_at)) / 60000 : 1e9;
        if (mins < b.cooldown_min && !a.p_confirm) return { ok: false, needs_confirm: true, minutes: Math.round(mins), card: cardJson(c, b, true) };
        c.stamps++; c.total_stamps++; c.last_stamp_at = new Date().toISOString(); const e = addEv(c, b, 'stamp', { idem: a.p_idem }); return { ok: true, event_id: e.id, card: cardJson(c, b, true) }; },
      club_redeem: a => { const b = biz(a.p_slug); const prev = db.events.find(e => e.idem === a.p_idem);
        if (prev) { if (prev.slug !== b.slug) err('Código de operación no válido.'); return { ok: true, repeated: true, event_id: prev.id, card: cardJson(db.cards[prev.token], b, true) }; }
        const c = db.cards[a.p_token]; own(c, b); if (c.stamps < b.goal) err(`Todavía no completa los ${b.goal} sellos (lleva ${c.stamps}).`);
        c.stamps = 0; c.cycle++; c.total_redeems++; const e = addEv(c, b, 'redeem', { idem: a.p_idem, note: b.reward }); return { ok: true, event_id: e.id, card: cardJson(c, b, true) }; },
      club_undo: a => { const b = biz(a.p_slug), e = db.events.find(x => x.id === a.p_event_id); if (!e || e.slug !== b.slug) err('Operación no encontrada.'); if (e.undone) err('Esa operación ya se deshizo.');
        const c = db.cards[e.token]; const last = db.events.filter(x => x.token === c.token && !x.undone && (x.type === 'stamp' || x.type === 'redeem')).pop();
        if (last !== e) err('Solo se puede deshacer la última operación de esta tarjeta.');
        if (e.type === 'stamp') { c.stamps = Math.max(0, c.stamps - 1); c.total_stamps = Math.max(0, c.total_stamps - 1); e.undone = true;
          const ls = db.events.filter(x => x.token === c.token && x.type === 'stamp' && !x.undone).pop(); c.last_stamp_at = ls ? ls.at : null; }
        else { c.stamps = b.goal; c.cycle = Math.max(1, c.cycle - 1); c.total_redeems = Math.max(0, c.total_redeems - 1); e.undone = true; }
        addEv(c, b, 'undo', { note: 'deshace #' + e.id }); return { ok: true, card: cardJson(c, b, true) }; },
      club_activity: a => { const b = biz(a.p_slug); return db.events.filter(e => e.slug === b.slug).slice(-(a.p_limit || 30)).reverse()
        .map(e => ({ id: e.id, type: e.type, at: e.at, stamps: e.stamps, undone: e.undone, note: e.note || null, customer: db.cards[e.token]?.name, token: e.token, by: db.staff[e.by]?.name || 'Empleado' })); },
      club_stats: a => { const b = biz(a.p_slug), ev = db.events.filter(e => e.slug === b.slug && !e.undone);
        return { members: Object.values(db.cards).filter(c => c.slug === b.slug).length, stamps_today: ev.filter(e => e.type === 'stamp' && nyDay(e.at) === nyDay(Date.now())).length,
          stamps_total: ev.filter(e => e.type === 'stamp').length, redeems: ev.filter(e => e.type === 'redeem').length, ready: Object.values(db.cards).filter(c => c.slug === b.slug && c.stamps >= b.goal).length }; },
      club_save_rules: a => { const me = db.staff[db.me]; if (me && me.role === 'staff') err('Solo el dueño puede cambiar las reglas.'); const b = biz(a.p_slug);
        if (Object.values(db.cards).some(c => c.slug === b.slug && c.stamps > a.p_goal)) err(`Hay clientes con más de ${a.p_goal} sellos. Canjea esos premios antes de bajar la meta.`);
        Object.assign(b, { reward: (a.p_reward || '').trim() || b.reward, goal: a.p_goal || b.goal, approved: !!a.p_approved, notice: (a.p_notice || '').trim() || null,
          cooldown_min: a.p_cooldown ?? b.cooldown_min, max_per_day: a.p_max_day ?? b.max_per_day }); return pub(b); },
      club_staff_list: a => { const b = biz(a.p_slug); return Object.values(db.staff).filter(s => s.slug === b.slug).map(s => ({ user_id: s.email, name: s.name, role: s.role, email: s.email, active: s.active })); },
      club_set_staff: a => { const me = db.staff[db.me]; if (me.role === 'staff') err('Solo el dueño puede agregar empleados.'); const b = biz(a.p_slug);
        const em = (a.p_email || '').trim().toLowerCase(); if (!/@/.test(em)) err('Escribe un correo válido.');
        db.staff[em] = { email: em, role: a.p_role, name: a.p_name || em.split('@')[0], slug: b.slug, active: true }; return F.club_staff_list(a); },
      club_remove_staff: a => { const b = biz(a.p_slug), t = db.staff[a.p_user_id]; if (!t || t.slug !== b.slug) err('Empleado no encontrado.'); if (t.email === db.me) err('No te puedes quitar a ti mismo.'); t.active = false; return F.club_staff_list(a); },
      club_admin_businesses: () => { const me = db.staff[db.me]; if (!me || me.role !== 'superadmin') err('Solo el administrador general.');
        return Object.values(db.businesses).map(b => ({ slug: b.slug, name: b.name, active: true, goal: b.goal, reward: b.reward, approved: b.approved, brand: b.brand,
          members: Object.values(db.cards).filter(c => c.slug === b.slug).length, stamps: db.events.filter(e => e.slug === b.slug && e.type === 'stamp' && !e.undone).length })); },
      club_admin_save_business: a => { const me = db.staff[db.me]; if (!me || me.role !== 'superadmin') err('Solo el administrador general.');
        const s = (a.p_slug || '').trim().toLowerCase(); if (!/^[a-z0-9-]{2,40}$/.test(s)) err('El código del negocio solo lleva letras minúsculas, números y guiones.');
        const old = db.businesses[s]; db.businesses[s] = Object.assign(old || { goal: a.p_goal || 8, reward: a.p_reward || 'Premio', approved: false, notice: null, cooldown_min: 3, max_per_day: 3 },
          { slug: s, name: a.p_name, brand: Object.assign({}, old && old.brand, a.p_brand) }); return F.club_admin_businesses(); },
    };
    return {
      rpc(fn, a) { const f = F[fn]; if (!f) err('Función desconocida'); db = load() || db; const r = f(a); save(); return Promise.resolve(JSON.parse(JSON.stringify(r ?? null))); },
      user() { db = load() || db; return Promise.resolve(db.me ? { email: db.me } : null); },
      signIn(email) { const em = (email || '').trim().toLowerCase(); if (!/@/.test(em)) err('Escribe tu correo.'); db.me = em;
        // en la demo, la primera persona queda como dueña de Rolen's para poder probar enseguida
        if (!Object.keys(db.staff).length) db.staff[em] = { email: em, role: 'owner', name: em.split('@')[0], slug: 'rolens', active: true };
        save(); return Promise.resolve(); },
      signOut() { db.me = null; save(); return Promise.resolve(); },
      reset() { localStorage.removeItem(K); },
    };
  })();

  window.Club = { demo, rpc, auth, uuid, resetDemo: () => Demo.reset() };
})();
