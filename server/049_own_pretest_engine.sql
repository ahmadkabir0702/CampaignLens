-- =====================================================================
--  049: the in-house pre-test engine, switched on per account
--
--  Campaign Lens can now score a pre-test itself (server/engine) instead
--  of sending it to the scoring service. It is a trial, on for one account
--  only, and changes nothing for anyone else:
--
--    app_users.use_own_pretest   false for everyone. When true, pre-tests
--                                that account runs are scored in-house and
--                                use none of the scoring service's quota.
--    brainsuite_jobs.engine      'lens' on a pre-test scored in-house,
--                                null on every other test.
--    lens_media                  the heatmap video and stills of an in-house
--                                pre-test. The scoring service hosts its
--                                own; ours are kept here and go when the
--                                report goes.
--
--  Unlike the section flags (014, 021), this one defaults to OFF: an
--  account gets the in-house engine only when someone turns it on, in
--  Admin or with the update at the end.
--
--  Safe to run more than once.
-- =====================================================================

begin;

alter table app_users add column if not exists use_own_pretest boolean not null default false;

alter table brainsuite_jobs add column if not exists engine text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'brainsuite_jobs_engine_chk') then
    alter table brainsuite_jobs add constraint brainsuite_jobs_engine_chk
      check (engine is null or engine in ('lens'));
  end if;
end $$;

create table if not exists lens_media (
  job_id     uuid not null references brainsuite_jobs(id) on delete cascade,
  k          text not null,           -- heatmovie, still0..3, frame0..5
  label      text,
  t          numeric,                 -- the moment in the video, in seconds
  mime       text not null,
  data       bytea not null,
  created_at timestamptz not null default now(),
  primary key (job_id, k)
);

-- Server-only, like the other app tables.
alter table lens_media enable row level security;

-- The one account it is on for. Does nothing until that login exists; it
-- can also be switched on in Admin, under the login's sections.
update app_users set use_own_pretest = true where lower(username) = 'khalid';

insert into schema_migrations (name) values ('049_own_pretest_engine.sql') on conflict (name) do nothing;

commit;

select username, use_own_pretest from app_users where use_own_pretest;
