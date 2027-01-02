-- Myat-Kaung: app အတွက် superuser မဟုတ်သော database user ဖန်တီးခြင်း။
-- postgres user နဲ့ myat_kaung database ပေါ်မှာ run ပါ။ Error တက်ရင် ဘာမှ မပြောင်းပါ။
\set ON_ERROR_STOP on
BEGIN;

CREATE ROLE myatkaung_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER DATABASE myat_kaung OWNER TO myatkaung_app;
ALTER SCHEMA public OWNER TO pg_database_owner;

DO $$
DECLARE item record;
BEGIN
  -- Tables and views (sequences that belong to a column follow their table).
  FOR item IN
    SELECT c.oid::regclass AS name,
           CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END AS kind
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','v','m','S')
      AND NOT (c.relkind = 'S' AND EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a','i')))
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO myatkaung_app', item.kind, item.name);
  END LOOP;
  FOR item IN SELECT p.oid::regprocedure AS name FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO myatkaung_app', item.name);
  END LOOP;
  FOR item IN SELECT t.oid::regtype AS name FROM pg_type t WHERE t.typnamespace = 'public'::regnamespace AND t.typtype = 'e' LOOP
    EXECUTE format('ALTER TYPE %s OWNER TO myatkaung_app', item.name);
  END LOOP;
END $$;

COMMIT;
