-- Non-destructive performance and policy cleanup for Al-Amin.
-- Apply only after reviewing this migration and taking an independent backup.

create index if not exists audit_logs_actor_id_idx on public.audit_logs (actor_id);
create index if not exists finance_entries_created_by_idx on public.finance_entries (created_by);
create index if not exists finance_entries_member_profile_id_idx on public.finance_entries (member_profile_id);
create index if not exists finance_entries_payment_submission_id_idx on public.finance_entries (payment_submission_id);
create index if not exists member_applications_user_id_idx on public.member_applications (user_id);
create index if not exists org_media_created_by_idx on public.org_media (created_by);
create index if not exists org_settings_updated_by_idx on public.org_settings (updated_by);
create index if not exists payment_submissions_member_id_idx on public.payment_submissions (member_id);
create index if not exists payment_submissions_reviewed_by_idx on public.payment_submissions (reviewed_by);
create index if not exists payment_submissions_status_created_at_idx on public.payment_submissions (status, created_at desc);
create index if not exists finance_entries_entry_date_idx on public.finance_entries (entry_date desc);

-- Keep the public gallery readable while avoiding an ALL policy that also
-- overlaps the public SELECT policy for authenticated users.
drop policy if exists "Main admins manage organization media" on public.org_media;
create policy "Main admins insert organization media"
  on public.org_media for insert to authenticated
  with check (private.is_current_user_main_admin());
create policy "Main admins update organization media"
  on public.org_media for update to authenticated
  using (private.is_current_user_main_admin())
  with check (private.is_current_user_main_admin());
create policy "Main admins delete organization media"
  on public.org_media for delete to authenticated
  using (private.is_current_user_main_admin());

-- Restrict direct member_profiles reads to the member's own row or a Main Admin.
-- The public-safe member_directory view remains the directory surface.
drop policy if exists "member_profiles_directory_select" on public.member_profiles;
drop policy if exists "members read own profile" on public.member_profiles;
drop policy if exists "main admins read all member profiles" on public.member_profiles;
create policy "members read own profile"
  on public.member_profiles for select to authenticated
  using (id = (select auth.uid()));
create policy "main admins read all member profiles"
  on public.member_profiles for select to authenticated
  using (private.is_current_user_main_admin());

-- The directory view intentionally exposes only member_id, full_name,
-- approved photo_url, and status. Run it as its postgres owner so its narrow
-- projection remains available while direct base-table reads stay restricted.
alter view public.member_directory set (security_invoker = false);
