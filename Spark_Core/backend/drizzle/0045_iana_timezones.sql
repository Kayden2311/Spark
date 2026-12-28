-- Fast IANA time zone validation (Task 6 PR 4). Reading pg_catalog.pg_timezone_names materializes every
-- zone file on disk (~270-310 ms per lookup on Windows PostgreSQL 18), which caused auth_register_password to
-- time out inside spark.validate_timezone(). Store a read-only snapshot keyed by exact C-collated name from
-- pg_catalog.pg_timezone_names so checks match case sensitivity, included abbreviations (such as EST), and
-- reject POSIX strings (such as Foo+3), unlisted abbreviations (such as PDT), empty strings, and NULL.
-- Refresh this table in a follow-up migration after an OS/PostgreSQL tzdata update changes zone names.
CREATE TABLE spark.iana_timezones (
  name text COLLATE "C" PRIMARY KEY
);
--> statement-breakpoint
ALTER TABLE spark.iana_timezones ENABLE ROW LEVEL SECURITY;
ALTER TABLE spark.iana_timezones FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_maintenance ON spark.iana_timezones TO spark_owner USING (true) WITH CHECK (true);
CREATE POLICY iana_timezones_read ON spark.iana_timezones FOR SELECT TO spark_app USING (true);
REVOKE ALL ON TABLE spark.iana_timezones FROM PUBLIC, spark_app, spark_auth, spark_worker;
GRANT SELECT ON TABLE spark.iana_timezones TO spark_app;
--> statement-breakpoint
INSERT INTO spark.iana_timezones (name)
SELECT DISTINCT name FROM pg_catalog.pg_timezone_names
ON CONFLICT (name) DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION spark.valid_timezone(p_zone text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p_zone IS NOT NULL AND EXISTS (SELECT 1 FROM spark.iana_timezones z WHERE z.name = p_zone COLLATE "C");
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION spark.validate_timezone() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT spark.valid_timezone(NEW.timezone) THEN
    RAISE EXCEPTION 'Invalid IANA timezone' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION spark.valid_timezone(text), spark.validate_timezone() FROM PUBLIC, spark_app, spark_auth, spark_worker;
