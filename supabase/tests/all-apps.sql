-- Checks the "All apps" migration: recap_apps() and a null p_app meaning every app. Run after
-- hardening.sql on the same scratch database (it works whatever other apps are already there).
\set ON_ERROR_STOP 1

update public.recap_settings
set replay_sample = 1, session_sample = 1, daily_sessions = null, max_db_mb = null, max_replay_mb = null;

-- Two apps, one session each, both visiting a screen of the same name (a website and its phone app).
set role anon;
do $$
declare app text;
begin
  foreach app in array array['all-web', 'all-app'] loop
    perform public.recap_ingest(jsonb_build_object(
      'appId', app,
      'session', jsonb_build_object(
        'id', case app when 'all-web' then '77777777-0000-4000-8000-000000000001' else '77777777-0000-4000-8000-000000000002' end,
        'startedAt', now() - interval '1 hour', 'anonymousId', app || '-install', 'device', jsonb_build_object('platform', 'ios')),
      'events', jsonb_build_array(
        jsonb_build_object('type', 'screen', 't', 0, 'at', now() - interval '1 hour', 'screen', '/all-apps-home', 'data', '{}'::jsonb),
        jsonb_build_object('type', 'tap', 't', 500, 'at', now() - interval '1 hour', 'screen', '/all-apps-home',
                           'data', jsonb_build_object('nx', 0.5, 'ny', 0.5, 'label', 'Start')))));
  end loop;
end $$;

-- Anon can't list the apps.
do $$ begin
  begin perform public.recap_apps(); raise exception 'FAIL: anon listed apps';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Strangers see no apps.
set role authenticated;
set request.jwt.claims = '{"email":"stranger@example.com"}';
do $$ begin
  if (select count(*) from public.recap_apps()) <> 0 then raise exception 'FAIL: stranger saw apps'; end if;
  if (select count(*) from public.recap_screen_stats(null, now() - interval '1 day')) <> 0 then raise exception 'FAIL: stranger saw all-app screens'; end if;
end $$;

-- Members see every app, and a null app adds them all up.
set request.jwt.claims = '{"email":"team@example.com"}';
do $$
declare
  since timestamptz := now() - interval '2 days';
  until timestamptz := now() + interval '1 minute';
  one bigint;
  every bigint;
begin
  if (select sessions from public.recap_apps() where app_id = 'all-web') <> 1
     or (select sessions from public.recap_apps() where app_id = 'all-app') <> 1 then
    raise exception 'FAIL: recap_apps counts %', (select json_agg(a) from public.recap_apps() a);
  end if;
  if (select sum(sessions) from public.recap_apps()) <> (select count(*) from public.recap_sessions) then
    raise exception 'FAIL: recap_apps left sessions out';
  end if;

  -- Screens: one per app, both under "all".
  if (select views from public.recap_screen_stats('all-web', since) where screen = '/all-apps-home') <> 1 then
    raise exception 'FAIL: one app''s screen stats';
  end if;
  select views into every from public.recap_screen_stats(null, since) where screen = '/all-apps-home';
  if every <> 2 then raise exception 'FAIL: all-app screen stats (% views)', every; end if;

  -- Analytics: "all" is the sum of every app.
  select sum(events) into one from public.recap_apps() a, lateral public.recap_event_names(a.app_id, since, until);
  select sum(events) into every from public.recap_event_names(null, since, until);
  if every is distinct from one then raise exception 'FAIL: event names, all % vs sum %', every, one; end if;

  select sum(value) into one from public.recap_apps() a, lateral public.recap_trend(a.app_id, since, until, 'Session started');
  select sum(value) into every from public.recap_trend(null, since, until, 'Session started');
  if every is distinct from one then raise exception 'FAIL: trend, all % vs sum %', every, one; end if;

  select sum(events) into one from public.recap_apps() a, lateral public.recap_breakdown(a.app_id, since, until, 'Session started', 'platform');
  select sum(events) into every from public.recap_breakdown(null, since, until, 'Session started', 'platform');
  if every is distinct from one then raise exception 'FAIL: breakdown, all % vs sum %', every, one; end if;

  if (select users from public.recap_funnel(null, since, until, array['Viewed /all-apps-home', 'Tapped Start']) where step = 2) <> 2 then
    raise exception 'FAIL: all-app funnel';
  end if;
  if (select users from public.recap_funnel('all-app', since, until, array['Viewed /all-apps-home', 'Tapped Start']) where step = 2) <> 1 then
    raise exception 'FAIL: one app''s funnel';
  end if;
  if (select sum(users) from public.recap_retention(null, since, until, 'day') where period = 0)
     < (select sum(users) from public.recap_retention('all-web', since, until, 'day') where period = 0) + 1 then
    raise exception 'FAIL: all-app retention';
  end if;
  if (select count(*) from public.recap_event_properties(null, since, until, 'Tapped Start')) <> 0 then
    raise exception 'FAIL: tap labels listed as properties';
  end if;
end $$;
reset role;

select 'ALL-APPS CHECKS PASSED' as result;
