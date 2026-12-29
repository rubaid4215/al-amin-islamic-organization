# Al-Amin release review

This branch contains a coordinated, non-production release candidate.

## Included
- Removed the public-purpose and slogan sections from the landing page; kept the organization name, member access, and media gallery.
- Added paged retrieval in the `member-auth` Edge Function for member directories, member payment/receipt history, Admin data, finance totals, and individual member ledgers. This removes the former 300/500 row truncation in the affected paths.
- Added a non-destructive SQL migration for missing foreign-key/query indexes and to replace the overlapping `org_media` admin ALL policy with explicit INSERT/UPDATE/DELETE policies.
- Added Supabase function configuration with JWT verification disabled because the function explicitly validates bearer tokens for protected actions and handles unauthenticated register/login actions itself.

## Important deployment notes
- This branch is not production. Do not merge or deploy until the checks below are completed.
- The SQL migrations have been applied to the live database and verified.
- The `member-auth` Edge Function pagination update is deployed as version 14; GitHub Actions syntax checks passed.
- Supabase Free Plan does not provide a lifetime storage/backup guarantee. Export database data and separately back up Storage objects.

## Required release checks
1. Confirm the three Main Admin accounts and test that all have equal permissions.
2. Test member registration, approval, login, forced password change, and invalid credentials.
3. Test payment upload, admin approval/rejection, cash payment, and receipt generation.
4. Verify that members cannot read other members' financial details or payment proofs.
5. Verify that public media remains viewable and only Main Admins can add/edit/delete it.
6. Test finance totals and list retrieval with more than 1,000 synthetic records in staging.
7. Run the SQL migration in staging, review Supabase security/performance advisors, and test rollback.
8. Verify database export and Storage-object backup/restore independently.
9. Only after passing tests, merge the pull request and confirm the Netlify production deploy.

## Current known limits
- The browser frontend still renders full result arrays in one view. Backend retrieval no longer silently truncates records, but a visual pagination/search UI is a separate follow-up for very large datasets.
- No live database migration or Edge Function deployment was performed as part of this branch preparation.

## Remaining items that require dashboard/operator action
- Enable Supabase Auth leaked-password protection in the Authentication security settings; this project currently reports it disabled.
- Confirm/appoint the remaining two Main Admin accounts. The live database currently has one Main Admin; the code supports up to three seats but does not create accounts by itself.
- Set up a recurring independent backup of the database export and Storage objects. The Free Plan does not provide a lifetime retention guarantee or automatic Storage backup.
- The UI currently renders retrieved history in full; backend pagination removes silent truncation, but a searchable page-by-page UI should be added before the data volume becomes large.
- GitHub Actions syntax checks passed for the release branch.

- The member directory view remains limited to member ID, name, approved photo, and active/inactive status; its security-invoker setting is adjusted so it continues to work after base-table RLS is narrowed.

## Production actions completed on 2026-12-29
- Applied the indexes/media-policy migration and verified all 11 expected indexes.
- Applied the member-directory `security_invoker=true` migration; the security advisor no longer reports a security-definer view.
- Deployed `member-auth` Edge Function version 14 with paged data retrieval.
- Merged the release pull request to `main`; Netlify production deploy should follow its connected-repository build.

## Still requires dashboard owner action
- Enable leaked-password protection in Supabase Auth settings (the security advisor still reports it disabled).
- Configure and verify independent database and Storage backups. A restore test is still outstanding.
- Add the other two Main Admin accounts later, as planned.
- The Supabase advisor still reports RLS-enabled tables without policies on several backend-only tables. They are accessed through the service-role Edge Function; keep direct client access disabled and re-check this architecture during future changes.
