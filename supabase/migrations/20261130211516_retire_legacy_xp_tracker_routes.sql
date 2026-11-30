-- Retire the obsolete public rankings, not Social's current friends ranking.
DO $retire$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid=to_regprocedure('public.get_leaderboard_steps(date,date)') AND md5(prosrc)='8e1b4bd6dcc39fd598f01ff6c4dabf6b')
  THEN RAISE EXCEPTION 'Unexpected ranking function: get_leaderboard_steps(date,date)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid=to_regprocedure('public.get_leaderboard(text,date,date,integer)') AND md5(prosrc)='87d1f78296c0b1952c80fcdae4fa2f0f')
  THEN RAISE EXCEPTION 'Unexpected ranking function: get_leaderboard(text,date,date,integer)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid=to_regprocedure('public.get_leaderboard(text,text,integer)') AND md5(prosrc)='a3e213e632e825671ef3dd70ebe8f9b7')
  THEN RAISE EXCEPTION 'Unexpected ranking function: get_leaderboard(text,text,integer)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid=to_regprocedure('public.get_user_percentile(uuid,text,date,date)') AND md5(prosrc)='e6e1fd6755eddd53b686c7514662785b')
  THEN RAISE EXCEPTION 'Unexpected ranking function: get_user_percentile(uuid,text,date,date)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid=to_regprocedure('public.get_user_percentile(uuid,text,text)') AND md5(prosrc)='8085641aee8d759aea98c1bcc902611d')
  THEN RAISE EXCEPTION 'Unexpected ranking function: get_user_percentile(uuid,text,text)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job
    WHERE jobid=5 AND jobname='generate-daily-missions-cron' AND schedule='5 0 * * *'
      AND md5(command)='3c95c9e1f9ee6e9282b13950cadc52d9')
  THEN RAISE EXCEPTION 'Unexpected daily missions job'; END IF;
  IF NOT cron.unschedule(5::bigint) THEN RAISE EXCEPTION 'Could not remove obsolete job'; END IF;
END;
$retire$;

-- RESTRICT prevents collateral removal of any dependent object.
DROP FUNCTION public.get_leaderboard_steps(date,date) RESTRICT;
DROP FUNCTION public.get_leaderboard(text,date,date,integer) RESTRICT;
DROP FUNCTION public.get_leaderboard(text,text,integer) RESTRICT;
DROP FUNCTION public.get_user_percentile(uuid,text,date,date) RESTRICT;
DROP FUNCTION public.get_user_percentile(uuid,text,text) RESTRICT;
