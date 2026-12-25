begin;

revoke all on function public.get_tendo_workspace_state() from anon;
revoke all on function public.register_tendo_device(uuid, text, text) from anon;
revoke all on function public.apply_workspace_record_mutation(uuid, uuid, uuid, text, text, text, bigint, text[], jsonb) from anon;

grant execute on function public.get_tendo_workspace_state() to authenticated;
grant execute on function public.register_tendo_device(uuid, text, text) to authenticated;
grant execute on function public.apply_workspace_record_mutation(uuid, uuid, uuid, text, text, text, bigint, text[], jsonb) to authenticated;

commit;
