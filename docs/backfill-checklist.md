Before first `supabase db push` to staging or prod after 0000 baseline:

1. On prod (SQL editor):
   SELECT version, name, inserted_at FROM supabase_migrations.schema_migrations
   ORDER BY version;
   Note: what is recorded for 0020? Is 00201 present? Is 0000 present?
   Is 0022 present? Is 0025? Is 0026?

2. Diff against `ls supabase/migrations/*.sql`. Identify missing rows.

3. Insert rows for 0000..0026 as needed. Use the version that prod
   actually recorded (do not rewrite history — if prod recorded
   `0020_team_invite_tokens`, insert that version even though the file
   is now `00201_team_invite_tokens`).

4. Only after prod's schema_migrations is complete, dry-run against staging.
