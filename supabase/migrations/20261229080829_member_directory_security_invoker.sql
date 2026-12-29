-- Ensure the member directory view runs with caller permissions.
-- The member-auth Edge Function uses the service role to read this view;
-- authenticated users cannot bypass base-table RLS through the view.
alter view public.member_directory set (security_invoker = true);
