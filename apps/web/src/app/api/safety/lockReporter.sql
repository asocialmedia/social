SELECT 'ok'::text AS ok FROM pg_advisory_xact_lock(hashtextextended($1, 1))
