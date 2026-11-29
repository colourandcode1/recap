-- Recap: "All apps" in the dashboard. Run after the earlier Recap migrations. Safe to run again.
--
-- One database can hold several apps (a website and its phone app, say). The dashboard can now show
-- them together:
--   1. recap_apps() lists the apps with their session counts, for the dashboard's app menu. Its
--      presence also tells the dashboard this database can show all apps at once.
--   2. The screen and analytics functions treat a null p_app as "every app". The function bodies are
--      the same as before apart from that.

-- ------------------------------------------------------------------ 1. the apps in this database

create or replace function public.recap_apps()
returns table (app_id text, sessions bigint, last_seen timestamptz)
language sql
stable
security invoker
set search_path = public
as $$
  select s.app_id, count(*), max(s.started_at)
  from public.recap_sessions s
  group by s.app_id
  order by count(*) desc, s.app_id collate "C"
$$;

revoke all on function public.recap_apps() from public, anon;
grant execute on function public.recap_apps() to authenticated;

-- ------------------------------------------------------------------ 2. a null app means every app

-- Per-screen totals for the overview page.
create or replace function public.recap_screen_stats(p_app text, p_since timestamptz)
returns table (screen text, views bigint, taps bigint, sessions bigint, exits bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with ev as (
    select e.screen, e.type, e.session_id
    from public.recap_events e
    where (p_app is null or e.app_id = p_app) and e.at >= p_since and e.screen is not null
  ),
  exits as (
    select s.last_screen as screen, count(*) as n
    from public.recap_sessions s
    where (p_app is null or s.app_id = p_app) and s.started_at >= p_since and s.last_screen is not null
    group by s.last_screen
  )
  select
    ev.screen,
    count(*) filter (where ev.type = 'screen') as views,
    count(*) filter (where ev.type = 'tap') as taps,
    count(distinct ev.session_id) as sessions,
    coalesce(max(exits.n), 0) as exits
  from ev
  left join exits on exits.screen = ev.screen
  group by ev.screen
  order by views desc, taps desc
$$;

create or replace function public.recap_event_names(p_app text, p_since timestamptz, p_until timestamptz default now())
returns table (name text, kind text, events bigint, users bigint, last_seen timestamptz)
language sql
stable
security invoker
set search_path = public
as $$
  select name, min(kind), count(*), count(distinct distinct_id), max(at)
  from public.recap_analytics_events
  where (p_app is null or app_id = p_app) and at >= p_since and at < p_until
  group by name
  order by count(*) desc, name collate "C"
$$;

-- Top values of each property sent with one custom event.
create or replace function public.recap_event_properties(
  p_app text, p_since timestamptz, p_until timestamptz, p_event text
) returns table (key text, value text, events bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with kv as (
    select p.key, p.value, count(*) as n
    from public.recap_analytics_events e
    cross join lateral jsonb_each_text(case when jsonb_typeof(e.data) = 'object' then e.data else '{}'::jsonb end) p
    where (p_app is null or e.app_id = p_app) and e.at >= p_since and e.at < p_until and e.name = p_event
      and p.key not in ('name', 'label', 'x', 'y', 'nx', 'ny', 'from')
    group by p.key, p.value
  ), ranked as (
    select kv.*, row_number() over (partition by kv.key order by kv.n desc, kv.value collate "C") as r from kv
  )
  select key, value, n from ranked where r <= 10 order by key collate "C", n desc, value collate "C"
$$;

-- Events (or unique users) per hour, day, week or month. With a breakdown, the six biggest
-- segments are kept and the rest are grouped as "Other".
create or replace function public.recap_trend(
  p_app text,
  p_since timestamptz,
  p_until timestamptz default now(),
  p_event text default 'Session started',
  p_measure text default 'total',
  p_interval text default 'day',
  p_breakdown text default null,
  p_filters jsonb default '{}'::jsonb,
  p_tz text default 'UTC'
) returns table (bucket timestamptz, segment text, value bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with ev as (
    select
      date_trunc(p_interval, e.at at time zone p_tz) at time zone p_tz as bucket,
      case when p_breakdown is null then 'All'
           else public.recap_prop(p_breakdown, e.platform, e.app_version, e.os_version, e.device_model, e.locale, e.screen, e.data)
      end as seg,
      e.distinct_id
    from public.recap_analytics_events e
    where (p_app is null or e.app_id = p_app) and e.at >= p_since and e.at < p_until
      and (p_event is null or e.name = p_event)
      and public.recap_filter_ok(p_filters, e.platform, e.app_version, e.os_version, e.device_model, e.locale)
  ), top as (
    select seg from ev group by seg order by count(*) desc, seg collate "C" limit 6
  )
  select bucket,
         case when seg in (select seg from top) then seg else 'Other' end as segment,
         case when p_measure = 'uniques' then count(distinct distinct_id) else count(*) end as value
  from ev
  group by 1, 2
  order by 1, (case when seg in (select seg from top) then seg else 'Other' end) collate "C"
$$;

create or replace function public.recap_breakdown(
  p_app text,
  p_since timestamptz,
  p_until timestamptz,
  p_event text,
  p_property text,
  p_filters jsonb default '{}'::jsonb
) returns table (segment text, events bigint, users bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select public.recap_prop(p_property, e.platform, e.app_version, e.os_version, e.device_model, e.locale, e.screen, e.data),
         count(*),
         count(distinct e.distinct_id)
  from public.recap_analytics_events e
  where (p_app is null or e.app_id = p_app) and e.at >= p_since and e.at < p_until
    and (p_event is null or e.name = p_event)
    and public.recap_filter_ok(p_filters, e.platform, e.app_version, e.os_version, e.device_model, e.locale)
  group by 1
  order by 2 desc,
    public.recap_prop(p_property, e.platform, e.app_version, e.os_version, e.device_model, e.locale, e.screen, e.data) collate "C"
  limit 50
$$;

-- Users who did each step in order, each step after the one before and all within the
-- conversion window of the first step. avg_seconds is the average time from the previous step.
create or replace function public.recap_funnel(
  p_app text,
  p_since timestamptz,
  p_until timestamptz,
  p_steps text[],
  p_window_minutes integer default 1440,
  p_breakdown text default null,
  p_filters jsonb default '{}'::jsonb
) returns table (step integer, segment text, users bigint, avg_seconds double precision)
language sql
stable
security invoker
set search_path = public
as $$
  with recursive ev as (
    select e.distinct_id, e.name, e.at,
           case when p_breakdown is null then 'All'
                else public.recap_prop(p_breakdown, e.platform, e.app_version, e.os_version, e.device_model, e.locale, e.screen, e.data)
           end as seg
    from public.recap_analytics_events e
    where (p_app is null or e.app_id = p_app) and e.at >= p_since and e.at < p_until
      and e.name = any (p_steps)
      and public.recap_filter_ok(p_filters, e.platform, e.app_version, e.os_version, e.device_model, e.locale)
  ), first_step as (
    select distinct on (distinct_id) distinct_id, at, seg
    from ev where name = p_steps[1]
    order by distinct_id, at
  ), f (distinct_id, seg, step, t0, t, prev) as (
    select distinct_id, seg, 1, at, at, at from first_step
    union all
    select f.distinct_id, f.seg, f.step + 1, f.t0, n.at, f.t
    from f
    cross join lateral (
      select min(e.at) as at from ev e
      where e.distinct_id = f.distinct_id
        and e.name = p_steps[f.step + 1]
        and e.at >= f.t
        and (p_steps[f.step + 1] <> p_steps[f.step] or e.at > f.t)
        and e.at <= f.t0 + make_interval(mins => p_window_minutes)
    ) n
    where f.step < cardinality(p_steps) and n.at is not null
  ), top as (
    select seg from f where step = 1 group by seg order by count(*) desc, seg collate "C" limit 6
  )
  select f.step,
         case when f.seg in (select seg from top) then f.seg else 'Other' end,
         count(*),
         case when f.step = 1 then null else avg(extract(epoch from f.t - f.prev))::double precision end
  from f
  group by 1, 2
  order by 1, (case when f.seg in (select seg from top) then f.seg else 'Other' end) collate "C"
$$;

-- Cohorts of users by when they first did p_start_event in the range, and how many of them did
-- p_return_event in each later day or week (period 0 is the cohort's own day or week).
create or replace function public.recap_retention(
  p_app text,
  p_since timestamptz,
  p_until timestamptz default now(),
  p_interval text default 'day',
  p_start_event text default 'Session started',
  p_return_event text default 'Session started',
  p_filters jsonb default '{}'::jsonb,
  p_tz text default 'UTC'
) returns table (cohort timestamptz, cohort_size bigint, period integer, users bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with base as (
    select e.distinct_id, e.name, e.at
    from public.recap_analytics_events e
    where (p_app is null or e.app_id = p_app) and e.at >= p_since and e.at < p_until
      and e.name in (p_start_event, p_return_event)
      and public.recap_filter_ok(p_filters, e.platform, e.app_version, e.os_version, e.device_model, e.locale)
  ), cohorts as (
    select distinct_id, date_trunc(p_interval, min(at) at time zone p_tz) at time zone p_tz as cohort
    from base where name = p_start_event
    group by distinct_id
  ), sizes as (
    select cohort, count(*) as n from cohorts group by cohort
  ), returned as (
    select distinct c.cohort, c.distinct_id,
           round(extract(epoch from (date_trunc(p_interval, b.at at time zone p_tz) at time zone p_tz) - c.cohort)
                 / case when p_interval = 'week' then 604800 else 86400 end)::integer as period
    from cohorts c
    join base b on b.distinct_id = c.distinct_id and b.name = p_return_event and b.at >= c.cohort
  )
  select s.cohort, s.n, r.period, count(*)
  from sizes s
  join returned r on r.cohort = s.cohort
  where r.period between 0 and 12
  group by s.cohort, s.n, r.period
  order by s.cohort, r.period
$$;
