-- SOURCE ONLY. Never apply to existing game/V2 DB. Dedicated approved FREE
-- V3 project only. Operator separately creates scoped login (no password here).
create schema dyad_v3_private;
revoke all on schema dyad_v3_private from public, anon, authenticated, service_role;
create role dyad_v3_keeper_runtime nologin nobypassrls;
grant usage on schema dyad_v3_private to dyad_v3_keeper_runtime;
create table dyad_v3_private.journal (
  journal_key text primary key check(journal_key ~ '^dyad-private-keeper/v3-public-v1/public/[0-9a-f]{32}/journal-v1[.]json$'),
  version uuid not null,
  fence bigint not null check(fence>=0),
  owner uuid,
  lease_until timestamptz,
  encrypted text not null check(length(encrypted)<=1200000),
  check((owner is null)=(lease_until is null))
);
create table dyad_v3_private.health (
  health_key text primary key check(health_key='dyad:keeper:public:v3-public-v1:health:v1'),
  journal_key text not null references dyad_v3_private.journal(journal_key),
  fence bigint not null check(fence>0),
  journal_version uuid not null,
  observed_at bigint not null,
  payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=8192)
);
alter table dyad_v3_private.journal enable row level security;
alter table dyad_v3_private.journal force row level security;
alter table dyad_v3_private.health enable row level security;
alter table dyad_v3_private.health force row level security;
revoke all on all tables in schema dyad_v3_private from public, anon, authenticated, service_role;
grant select,insert,update on dyad_v3_private.journal,dyad_v3_private.health to dyad_v3_keeper_runtime;
-- Before actual provisioning, narrow policies to exact approved namespace via
-- fixed literal (do not use mutable caller session settings). Dedicated DB
-- and non-bypass role mandatory, no DELETE privileges, no Data API exposure.
-- Intentionally no RLS policy or runtime login created here: source is fail
-- closed until operator independently verifies exact namespace/credentials.
