// Plantation Stock Supabase project. The anon key is public by design;
// what each caller may read or change is enforced by the database and
// the Edge Functions, not by this file.
export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL ?? 'https://pxzvayptwpvuvlenmdwp.supabase.co';
export const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY ??
  'sb_publishable_tKap42sXnzGzmVUoLAw4xQ__bkXq8l_';

export const SUPER_ADMIN_EMAIL = 'hqadmin.puigroups@gmail.com';

// Same key the (legacy) Stock module reads, so a signed-in worker opens Stock directly.
export const WORKER_SESSION_KEY = 'opp_auth_session';
export const LANG_KEY = 'opp_lang';

// MJM Intranet: the Worker Portal icon there signs people in to Mantap.
export const INTRANET_URL = 'https://mjmelon.github.io/MJM-Intranet/';

// CMMS 2 (MJM-Machinery-Portal) keeps the diesel records and the machine service
// requests sent from the mobile app. The phone only calls its mantap-worker
// function and uploads photos through one-time links; this key is public too.
export const CMMS_SUPABASE_URL =
  import.meta.env.VITE_CMMS_SUPABASE_URL ?? 'https://qcvbzzdbbqmnrljfnxjp.supabase.co';
export const CMMS_SUPABASE_ANON_KEY =
  import.meta.env.VITE_CMMS_SUPABASE_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFjdmJ6emRiYnFtbnJsamZueGpwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg1NDM0ODQsImV4cCI6MjA5NDExOTQ4NH0.PyNPxA_KR9LZ-QzYa5OuGTSYHTjvtG9Fm9ErxXtv-jM';
