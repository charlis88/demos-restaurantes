-- =====================================================================
-- CLUB DE FIDELIDAD · instalación en Supabase
-- Se pega completo en Supabase > SQL Editor > Run. Se puede correr de nuevo sin romper nada.
-- Los datos viven en el esquema privado "club" (no visible desde internet).
-- Desde las páginas solo se puede usar las funciones club_* de abajo, que revisan permisos.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;
create schema if not exists club;

create table if not exists club.businesses (
  id              uuid primary key default gen_random_uuid(),
  slug            text unique not null check (slug ~ '^[a-z0-9-]{2,40}$'),
  name            text not null,
  brand           jsonb not null default '{}',
  reward_goal     int  not null default 8 check (reward_goal between 2 and 30),
  reward_text     text not null default 'Premio',
  reward_approved boolean not null default false,
  cooldown_min    int  not null default 3 check (cooldown_min between 0 and 240),
  max_per_day     int  not null default 3 check (max_per_day between 1 and 50),
  notice          text,
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);

-- una persona = un puesto (superadmin sin negocio; dueño o empleado de un negocio)
create table if not exists club.staff (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  business_id uuid references club.businesses(id) on delete cascade,
  role        text not null check (role in ('superadmin','owner','staff')),
  name        text not null default '',
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  check ((role = 'superadmin') = (business_id is null))
);

create table if not exists club.customers (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references club.businesses(id) on delete cascade,
  name        text not null,
  phone       text,
  accepts_news boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists customers_biz on club.customers(business_id);

create table if not exists club.cards (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references club.businesses(id) on delete cascade,
  customer_id   uuid not null references club.customers(id) on delete cascade,
  token         text unique not null,
  stamps        int not null default 0 check (stamps >= 0),
  cycle         int not null default 1,
  total_stamps  int not null default 0,
  total_redeems int not null default 0,
  last_stamp_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists cards_biz on club.cards(business_id);

create table if not exists club.events (
  id           bigserial primary key,
  business_id  uuid not null references club.businesses(id) on delete cascade,
  card_id      uuid not null references club.cards(id) on delete cascade,
  user_id      uuid references auth.users(id) on delete set null,
  type         text not null check (type in ('enroll','stamp','redeem','undo')),
  stamps_after int not null,
  cycle        int not null,
  idem         text unique,
  undone       boolean not null default false,
  note         text,
  created_at   timestamptz not null default now()
);
create index if not exists events_card on club.events(card_id, created_at desc);
create index if not exists events_biz on club.events(business_id, created_at desc);

-- nadie entra directo a las tablas
revoke all on all tables in schema club from public, anon, authenticated;
revoke all on schema club from public, anon, authenticated;
alter table club.businesses enable row level security;
alter table club.staff      enable row level security;
alter table club.customers  enable row level security;
alter table club.cards      enable row level security;
alter table club.events     enable row level security;

-- ---------------------------------------------------------------- ayudantes
create or replace function club._me() returns club.staff
language sql stable security definer set search_path = '' as $$
  select s.* from club.staff s where s.user_id = auth.uid() and s.active
$$;

create or replace function club._need_staff() returns club.staff
language plpgsql stable security definer set search_path = '' as $$
declare m club.staff;
begin
  m := club._me();
  if m.user_id is null then raise exception 'No tienes permiso. Pide al dueño que te agregue como empleado.'; end if;
  return m;
end $$;

-- negocio sobre el que actúa: el propio; el superadmin elige por slug
create or replace function club._biz_for(p_slug text) returns club.businesses
language plpgsql stable security definer set search_path = '' as $$
declare m club.staff; b club.businesses;
begin
  m := club._need_staff();
  if m.role = 'superadmin' then
    select * into b from club.businesses where slug = p_slug;
  else
    select * into b from club.businesses where id = m.business_id;
  end if;
  if b.id is null then raise exception 'Negocio no encontrado.'; end if;
  return b;
end $$;

create or replace function club._card_json(c club.cards, b club.businesses, with_customer boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'token', c.token, 'stamps', c.stamps, 'goal', b.reward_goal, 'cycle', c.cycle,
    'total_stamps', c.total_stamps, 'total_redeems', c.total_redeems,
    'last_stamp_at', c.last_stamp_at, 'since', c.created_at,
    'name', cu.name, 'phone', case when with_customer then cu.phone end,
    'ready', c.stamps >= b.reward_goal,
    'history', coalesce((select jsonb_agg(jsonb_build_object('type',e.type,'at',e.created_at,'stamps',e.stamps_after) order by e.created_at desc)
                 from (select * from club.events where card_id = c.id and not undone and type in ('stamp','redeem')
                       order by created_at desc limit 8) e), '[]'::jsonb))
  from club.customers cu where cu.id = c.customer_id
$$;

-- ---------------------------------------------------------------- público (clientes)
create or replace function public.club_business(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('slug',slug,'name',name,'brand',brand,'goal',reward_goal,'reward',reward_text,
                            'approved',reward_approved,'notice',notice)
  from club.businesses where slug = p_slug and active
$$;

create or replace function public.club_enroll(p_slug text, p_name text, p_phone text default null, p_news boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare b club.businesses; cu uuid; c club.cards; tok text; nm text; ph text;
begin
  select * into b from club.businesses where slug = p_slug and active;
  if b.id is null then raise exception 'Negocio no encontrado.'; end if;
  nm := btrim(regexp_replace(coalesce(p_name,''), '\s+', ' ', 'g'));
  if char_length(nm) < 2 or char_length(nm) > 40 then raise exception 'Escribe tu nombre (2 a 40 letras).'; end if;
  ph := nullif(regexp_replace(coalesce(p_phone,''), '[^0-9+]', '', 'g'), '');
  if ph is not null and char_length(ph) not between 7 and 16 then raise exception 'Revisa el número de teléfono.'; end if;
  -- freno contra inscripciones masivas automáticas
  if (select count(*) from club.customers where business_id = b.id and created_at > now() - interval '1 hour') >= 300 then
    raise exception 'Demasiadas inscripciones seguidas. Intenta en un rato.';
  end if;
  insert into club.customers(business_id, name, phone, accepts_news) values (b.id, nm, ph, coalesce(p_news,false)) returning id into cu;
  tok := translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_');
  insert into club.cards(business_id, customer_id, token) values (b.id, cu, tok) returning * into c;
  insert into club.events(business_id, card_id, type, stamps_after, cycle) values (b.id, c.id, 'enroll', 0, 1);
  return jsonb_build_object('token', tok);
end $$;

create or replace function public.club_card(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c club.cards; b club.businesses;
begin
  select * into c from club.cards where token = p_token;
  if c.id is null then return null; end if;
  select * into b from club.businesses where id = c.business_id;
  return club._card_json(c, b, false) || jsonb_build_object('business', public.club_business(b.slug));
end $$;

-- ---------------------------------------------------------------- empleados
create or replace function public.club_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m club.staff; b club.businesses;
begin
  m := club._me();
  if m.user_id is null then
    return jsonb_build_object('role', null, 'can_claim', not exists(select 1 from club.staff where role = 'superadmin'));
  end if;
  select * into b from club.businesses where id = m.business_id;
  return jsonb_build_object('role', m.role, 'name', m.name,
    'business', case when b.id is null then null else public.club_business(b.slug) ||
      jsonb_build_object('cooldown_min', b.cooldown_min, 'max_per_day', b.max_per_day) end);
end $$;

-- el primero que entra al panel, si todavía no hay administrador, queda como administrador general
create or replace function public.club_claim_superadmin() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Primero entra con tu cuenta.'; end if;
  lock table club.staff in exclusive mode;
  if exists(select 1 from club.staff where role = 'superadmin') then raise exception 'Ya hay un administrador.'; end if;
  insert into club.staff(user_id, business_id, role, name) values (auth.uid(), null, 'superadmin', 'Administrador')
  on conflict (user_id) do update set business_id = null, role = 'superadmin', active = true;
  return public.club_me();
end $$;

create or replace function public.club_lookup(p_token text, p_slug text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare b club.businesses; c club.cards;
begin
  b := club._biz_for(p_slug);
  select * into c from club.cards where token = p_token;
  if c.id is null then raise exception 'Tarjeta no encontrada.'; end if;
  if c.business_id <> b.id then raise exception 'Esta tarjeta es de otro negocio.'; end if;
  return club._card_json(c, b, true);
end $$;

create or replace function public.club_find(p_q text, p_slug text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare b club.businesses; q text;
begin
  b := club._biz_for(p_slug);
  q := btrim(coalesce(p_q,''));
  if char_length(q) < 2 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('token', c.token, 'name', cu.name, 'phone', cu.phone, 'stamps', c.stamps, 'goal', b.reward_goal) x
    from club.cards c join club.customers cu on cu.id = c.customer_id
    where c.business_id = b.id
      and (cu.name ilike '%' || q || '%' or (cu.phone is not null and regexp_replace(q,'[^0-9]','','g') <> ''
           and cu.phone like '%' || regexp_replace(q,'[^0-9]','','g') || '%'))
    order by c.updated_at desc limit 12) s), '[]'::jsonb);
end $$;

-- registrar una compra
create or replace function public.club_stamp(p_token text, p_idem text, p_confirm boolean default false, p_slug text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare m club.staff; b club.businesses; c club.cards; prev club.events; today int; mins numeric;
begin
  m := club._need_staff();
  b := club._biz_for(p_slug);
  if p_idem is null or char_length(p_idem) < 8 then raise exception 'Falta el código de operación.'; end if;
  select * into prev from club.events where idem = p_idem;
  if prev.id is not null then  -- doble toque o reintento: no se repite
    if prev.business_id <> b.id then raise exception 'Código de operación no válido.'; end if;
    select * into c from club.cards where id = prev.card_id;
    return jsonb_build_object('ok', true, 'repeated', true, 'event_id', prev.id, 'card', club._card_json(c, b, true));
  end if;
  select * into c from club.cards where token = p_token for update;
  if c.id is null then raise exception 'Tarjeta no encontrada.'; end if;
  if c.business_id <> b.id then raise exception 'Esta tarjeta es de otro negocio.'; end if;
  if c.stamps >= b.reward_goal then raise exception 'La tarjeta ya está completa. Primero canjea el premio.'; end if;
  select count(*) into today from club.events
   where card_id = c.id and type = 'stamp' and not undone
     and (created_at at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date;
  if today >= b.max_per_day then
    raise exception 'Esta tarjeta ya recibió % sellos hoy (máximo del negocio).', today;
  end if;
  mins := extract(epoch from (now() - c.last_stamp_at)) / 60;
  if c.last_stamp_at is not null and mins < b.cooldown_min and not coalesce(p_confirm,false) then
    return jsonb_build_object('ok', false, 'needs_confirm', true, 'minutes', round(mins), 'card', club._card_json(c, b, true));
  end if;
  update club.cards set stamps = stamps + 1, total_stamps = total_stamps + 1, last_stamp_at = now(), updated_at = now()
   where id = c.id returning * into c;
  insert into club.events(business_id, card_id, user_id, type, stamps_after, cycle, idem, note)
  values (b.id, c.id, m.user_id, 'stamp', c.stamps, c.cycle, p_idem, case when p_confirm then 'confirmado (seguido)' end)
  returning * into prev;
  return jsonb_build_object('ok', true, 'event_id', prev.id, 'card', club._card_json(c, b, true));
end $$;

-- canjear el premio y empezar de nuevo
create or replace function public.club_redeem(p_token text, p_idem text, p_slug text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare m club.staff; b club.businesses; c club.cards; prev club.events;
begin
  m := club._need_staff();
  b := club._biz_for(p_slug);
  if p_idem is null or char_length(p_idem) < 8 then raise exception 'Falta el código de operación.'; end if;
  select * into prev from club.events where idem = p_idem;
  if prev.id is not null then
    if prev.business_id <> b.id then raise exception 'Código de operación no válido.'; end if;
    select * into c from club.cards where id = prev.card_id;
    return jsonb_build_object('ok', true, 'repeated', true, 'event_id', prev.id, 'card', club._card_json(c, b, true));
  end if;
  select * into c from club.cards where token = p_token for update;  -- bloquea: dos canjes a la vez no pasan
  if c.id is null then raise exception 'Tarjeta no encontrada.'; end if;
  if c.business_id <> b.id then raise exception 'Esta tarjeta es de otro negocio.'; end if;
  if c.stamps < b.reward_goal then raise exception 'Todavía no completa los % sellos (lleva %).', b.reward_goal, c.stamps; end if;
  update club.cards set stamps = 0, cycle = cycle + 1, total_redeems = total_redeems + 1, updated_at = now()
   where id = c.id returning * into c;
  insert into club.events(business_id, card_id, user_id, type, stamps_after, cycle, idem, note)
  values (b.id, c.id, m.user_id, 'redeem', 0, c.cycle, p_idem, b.reward_text) returning * into prev;
  return jsonb_build_object('ok', true, 'event_id', prev.id, 'card', club._card_json(c, b, true));
end $$;

-- deshacer la última operación de una tarjeta (empleado: 15 minutos; dueño: siempre)
create or replace function public.club_undo(p_event_id bigint, p_slug text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare m club.staff; b club.businesses; e club.events; c club.cards; last_id bigint;
begin
  m := club._need_staff();
  b := club._biz_for(p_slug);
  select * into e from club.events where id = p_event_id;
  if e.id is null or e.business_id <> b.id then raise exception 'Operación no encontrada.'; end if;
  if e.undone then raise exception 'Esa operación ya se deshizo.'; end if;
  if e.type not in ('stamp','redeem') then raise exception 'Esa operación no se puede deshacer.'; end if;
  select * into c from club.cards where id = e.card_id for update;
  select id into last_id from club.events where card_id = c.id and not undone and type in ('stamp','redeem')
   order by created_at desc, id desc limit 1;
  if last_id <> e.id then raise exception 'Solo se puede deshacer la última operación de esta tarjeta.'; end if;
  if m.role = 'staff' and e.created_at < now() - interval '15 minutes' then
    raise exception 'Pasaron más de 15 minutos. Pídele al dueño que lo corrija.';
  end if;
  if e.type = 'stamp' then
    update club.cards set stamps = greatest(stamps - 1, 0), total_stamps = greatest(total_stamps - 1, 0),
      last_stamp_at = (select max(created_at) from club.events where card_id = c.id and type = 'stamp' and not undone and id <> e.id),
      updated_at = now() where id = c.id returning * into c;
  else
    update club.cards set stamps = b.reward_goal, cycle = greatest(cycle - 1, 1), total_redeems = greatest(total_redeems - 1, 0),
      updated_at = now() where id = c.id returning * into c;
  end if;
  update club.events set undone = true where id = e.id;
  insert into club.events(business_id, card_id, user_id, type, stamps_after, cycle, note)
  values (b.id, c.id, m.user_id, 'undo', c.stamps, c.cycle, 'deshace #' || e.id);
  return jsonb_build_object('ok', true, 'card', club._card_json(c, b, true));
end $$;

-- historial del negocio
create or replace function public.club_activity(p_limit int default 30, p_slug text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b club.businesses;
begin
  b := club._biz_for(p_slug);
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('id', e.id, 'type', e.type, 'at', e.created_at, 'stamps', e.stamps_after, 'undone', e.undone,
      'note', e.note, 'customer', cu.name, 'token', c.token, 'by', coalesce(nullif(s.name,''), 'Empleado')) x
    from club.events e join club.cards c on c.id = e.card_id join club.customers cu on cu.id = c.customer_id
    left join club.staff s on s.user_id = e.user_id
    where e.business_id = b.id
    order by e.created_at desc, e.id desc limit least(greatest(p_limit,1),200)) s), '[]'::jsonb);
end $$;

create or replace function public.club_stats(p_slug text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare b club.businesses; tz text := 'America/New_York';
begin
  b := club._biz_for(p_slug);
  return jsonb_build_object(
    'members',      (select count(*) from club.cards where business_id = b.id),
    'stamps_today', (select count(*) from club.events where business_id = b.id and type = 'stamp' and not undone
                      and (created_at at time zone tz)::date = (now() at time zone tz)::date),
    'stamps_total', (select count(*) from club.events where business_id = b.id and type = 'stamp' and not undone),
    'redeems',      (select count(*) from club.events where business_id = b.id and type = 'redeem' and not undone),
    'ready',        (select count(*) from club.cards where business_id = b.id and stamps >= b.reward_goal));
end $$;

-- ---------------------------------------------------------------- dueño y administrador
create or replace function public.club_save_rules(p_reward text, p_goal int, p_approved boolean, p_notice text,
  p_cooldown int default null, p_max_day int default null, p_slug text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare m club.staff; b club.businesses;
begin
  m := club._need_staff();
  if m.role = 'staff' then raise exception 'Solo el dueño puede cambiar las reglas.'; end if;
  b := club._biz_for(p_slug);
  if exists(select 1 from club.cards where business_id = b.id and stamps > p_goal) then
    raise exception 'Hay clientes con más de % sellos. Canjea esos premios antes de bajar la meta.', p_goal;
  end if;
  update club.businesses set
    reward_text = coalesce(nullif(btrim(p_reward),''), reward_text),
    reward_goal = coalesce(p_goal, reward_goal),
    reward_approved = coalesce(p_approved, reward_approved),
    notice = nullif(btrim(coalesce(p_notice,'')), ''),
    cooldown_min = coalesce(p_cooldown, cooldown_min),
    max_per_day = coalesce(p_max_day, max_per_day)
  where id = b.id;
  return public.club_business(b.slug);
end $$;

create or replace function public.club_staff_list(p_slug text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare b club.businesses;
begin
  b := club._biz_for(p_slug);
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', s.name, 'role', s.role, 'email', u.email, 'active', s.active) order by s.role, s.name)
    from club.staff s join auth.users u on u.id = s.user_id where s.business_id = b.id), '[]'::jsonb);
end $$;

-- agregar empleado o dueño por correo (la persona primero crea su cuenta en el panel)
create or replace function public.club_set_staff(p_email text, p_role text, p_name text, p_slug text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare m club.staff; b club.businesses; uid uuid;
begin
  m := club._need_staff();
  if m.role = 'staff' then raise exception 'Solo el dueño puede agregar empleados.'; end if;
  if p_role not in ('owner','staff') then raise exception 'Puesto no válido.'; end if;
  if m.role = 'owner' and p_role = 'owner' then raise exception 'Solo el administrador puede agregar dueños.'; end if;
  b := club._biz_for(p_slug);
  select id into uid from auth.users where lower(email) = lower(btrim(p_email));
  if uid is null then raise exception 'Ese correo todavía no tiene cuenta. La persona debe entrar al panel y tocar "Crear cuenta".'; end if;
  if exists(select 1 from club.staff where user_id = uid and role = 'superadmin') then raise exception 'Esa cuenta es del administrador.'; end if;
  if exists(select 1 from club.staff where user_id = uid and business_id <> b.id) then raise exception 'Esa cuenta ya trabaja en otro negocio.'; end if;
  insert into club.staff(user_id, business_id, role, name) values (uid, b.id, p_role, coalesce(nullif(btrim(p_name),''), split_part(p_email,'@',1)))
  on conflict (user_id) do update set role = excluded.role, name = excluded.name, active = true;
  return public.club_staff_list(b.slug);
end $$;

create or replace function public.club_remove_staff(p_user_id uuid, p_slug text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare m club.staff; b club.businesses; t club.staff;
begin
  m := club._need_staff();
  if m.role = 'staff' then raise exception 'Solo el dueño puede quitar empleados.'; end if;
  b := club._biz_for(p_slug);
  select * into t from club.staff where user_id = p_user_id and business_id = b.id;
  if t.user_id is null then raise exception 'Empleado no encontrado.'; end if;
  if t.user_id = m.user_id then raise exception 'No te puedes quitar a ti mismo.'; end if;
  if m.role = 'owner' and t.role = 'owner' then raise exception 'Solo el administrador puede quitar dueños.'; end if;
  update club.staff set active = false where user_id = t.user_id;
  return public.club_staff_list(b.slug);
end $$;

create or replace function public.club_admin_businesses() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m club.staff;
begin
  m := club._need_staff();
  if m.role <> 'superadmin' then raise exception 'Solo el administrador general.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('slug', b.slug, 'name', b.name, 'active', b.active, 'goal', b.reward_goal,
     'reward', b.reward_text, 'approved', b.reward_approved, 'brand', b.brand,
     'members', (select count(*) from club.cards where business_id = b.id),
     'stamps', (select count(*) from club.events where business_id = b.id and type = 'stamp' and not undone)) order by b.created_at)
   from club.businesses b), '[]'::jsonb);
end $$;

create or replace function public.club_admin_save_business(p_slug text, p_name text, p_brand jsonb default '{}',
  p_goal int default 8, p_reward text default 'Premio', p_active boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare m club.staff;
begin
  m := club._need_staff();
  if m.role <> 'superadmin' then raise exception 'Solo el administrador general.'; end if;
  insert into club.businesses(slug, name, brand, reward_goal, reward_text, active)
  values (lower(btrim(p_slug)), btrim(p_name), coalesce(p_brand,'{}'), p_goal, p_reward, p_active)
  on conflict (slug) do update set name = excluded.name, brand = club.businesses.brand || excluded.brand, active = excluded.active;
  return public.club_admin_businesses();
end $$;

-- ---------------------------------------------------------------- permisos de las funciones
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'club\_%' loop
    execute format('revoke all on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'club' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
grant usage on schema public to anon, authenticated;

-- ---------------------------------------------------------------- primer negocio
insert into club.businesses(slug, name, brand, reward_goal, reward_text, reward_approved)
values ('rolens', 'Rolen''s Burger',
  '{"colors":{"bg":"#0b0a0c","accent":"#ffc93c","ink":"#fff7ec"},"font":"Yellowtail","flag":"ve","tagline":"Sabor venezolano en Orlando","instagram":"rolens_burgers","home":"https://charlis88.github.io/demos-restaurantes/rolens/"}',
  8, 'Una hamburguesa clásica gratis', false)
on conflict (slug) do nothing;
