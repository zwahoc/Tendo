begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
select ok(
  exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='sync_changes'),
  'sync_changes is published as the authenticated Realtime wakeup stream'
);
select * from finish();
rollback;
