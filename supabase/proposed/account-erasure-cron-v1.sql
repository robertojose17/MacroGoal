-- Apply after QA-mode endpoints are deployed. Store the same secret in Vault and the worker environment.
-- Vault key name: macrogoal_account_erasure_worker_secret. Never embed the secret in version control.
select cron.schedule('macrogoal-account-erasure-v1','* * * * *',$job$
  select net.http_post(
    url := 'https://esgptfiofoaeguslgvcq.supabase.co/functions/v1/account-erasure-worker',
    headers := jsonb_build_object('Content-Type','application/json','x-erasure-worker-secret',s.decrypted_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  )
  from vault.decrypted_secrets s where s.name='macrogoal_account_erasure_worker_secret'
$job$);
