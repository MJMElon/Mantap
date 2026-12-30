-- Tools Keluar Stor (Mantap): how the tools were given out.
--
--   "issueType"   'free_new' = new worker, free (company subsidy)
--                 'salary'   = salary deduction
--   "repayPeriod" salary deduction only: '1', '2', '3' (months) or 'other' (see "issueRemark")
--   "issueRemark" free text (required by the app for 'other')
--
-- Names follow the table's other camelCase columns (the apps send their records as they are).
-- Empty for every older record and for anything that is not a Tools stock-out.

alter table public.port_transactions add column if not exists "issueType"   text;
alter table public.port_transactions add column if not exists "repayPeriod" text;
alter table public.port_transactions add column if not exists "issueRemark" text;

alter table public.port_transactions drop constraint if exists port_transactions_issue_type_chk;
alter table public.port_transactions add constraint port_transactions_issue_type_chk
    check ("issueType" is null or "issueType" in ('free_new', 'salary'));
alter table public.port_transactions drop constraint if exists port_transactions_repay_period_chk;
alter table public.port_transactions add constraint port_transactions_repay_period_chk
    check ("repayPeriod" is null or "repayPeriod" in ('1', '2', '3', 'other'));
alter table public.port_transactions drop constraint if exists port_transactions_issue_remark_len;
alter table public.port_transactions add constraint port_transactions_issue_remark_len
    check ("issueRemark" is null or char_length("issueRemark") <= 500);
