# Al-Amin release review

This branch contains a coordinated, non-production release candidate.

## Included
- Removed the public-purpose and slogan sections from the landing page; kept the organization name, member access, and media gallery.
- Added paged retrieval in the `member-auth` Edge Function for member directories, member payment/receipt history, Admin data, finance totals, and individual member ledgers. This removes the former 300/500 row truncation in the affected paths.
- Added a non-destructive SQL migration for missing foreign-key/query indexes and to replace the overlapping `org_media` admin ALL policy with explicit INSERT/UPDATE/DELETE policies.
- Added Supabase function configuration with JWT verification disabled because the function explicitly validates bearer tokens for protected actions and handles unauthenticated register/login actions itself.

## Important deployment notes
- This branch is not production. Do not merge or deploy until the checks below are completed.
- The SQL migration is intentionally not applied to the live database.
- The Edge Function source is copied from the currently deployed function and includes the pagination changes. Deploy it only after reviewing and testing it against a staging project.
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
- No automated workflow run was returned for this branch yet. The workflow has been added, but its checks are not claimed as passed.

- The member directory view remains limited to member ID, name, approved photo, and active/inactive status; its security-invoker setting is adjusted so it continues to work after base-table RLS is narrowed.
