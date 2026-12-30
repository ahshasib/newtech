-- =============================================================================
-- Migration 016: Reseller Withdrawal vs Role Change Race-Condition Fix
-- TechVault E-Commerce Platform
--
-- IMPORTANT:
--   - Does NOT modify Migrations 010 or 015.
--   - Does NOT revoke or modify legacy Migration 009 withdrawal RPCs.
--   - Does NOT change withdrawal calculations, limits, payout rules, balances,
--     or admin review RPCs.
--   - Review manually before applying in Supabase SQL Editor.
--
-- Problem fixed:
--   In Migration 010, create_reseller_withdrawal_request_atomic() checked
--   public.profiles (role = 'reseller', account_status = 'Active') WITHOUT a
--   row lock before locking public.reseller_profiles FOR UPDATE.
--   When racing against Migration 015's change_user_role_atomic() for a
--   reseller -> admin transition (which leaves reseller_profiles.reseller_status
--   as 'Active'), the withdrawal transaction could pass the unlocked profiles
--   check, wait on reseller_profiles, and then insert a new 'Pending' withdrawal
--   for a user whose committed role is already 'admin'.
--
-- Locking strategy (deadlock-free with Migration 015):
--   Align lock order identically to Migration 015:
--     1. Lock public.profiles (id = v_user_id) FOR SHARE
--        - Verify role = 'reseller' and account_status = 'Active'
--        - Blocks concurrent role/status updates (FOR NO KEY UPDATE / FOR UPDATE)
--          until this withdrawal transaction commits or rolls back
--        - Compatible with concurrent withdrawals from the same reseller
--     2. Lock public.reseller_profiles (user_id = v_user_id) FOR UPDATE
--        - Serializes balance checks, idempotency check, insert, and reservation
--
--   Lock order matches Migration 015 (profiles -> reseller_profiles), so NO
--   AB-BA deadlock cycle can occur with change_user_role_atomic().
--
--   Isolation levels:
--     - READ COMMITTED: FOR SHARE blocks until concurrent role change commits,
--       then re-evaluates the committed row (EPQ) and rejects if role/status
--       is no longer ('reseller', 'Active').
--     - REPEATABLE READ / SERIALIZABLE: concurrent update to profiles fails
--       closed with SQLSTATE 40001 (serialization_failure), aborting safely.
-- =============================================================================

create or replace function public.create_reseller_withdrawal_request_atomic(
  p_amount numeric,
  p_payout_method text,
  p_payout_account text,
  p_note text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
  v_actor_name text;
  v_profile public.profiles%rowtype;
  v_reseller public.reseller_profiles%rowtype;
  v_existing public.reseller_withdrawal_requests%rowtype;
  v_req public.reseller_withdrawal_requests%rowtype;
  v_amount numeric(14, 2);
  v_method text := trim(coalesce(p_payout_method, ''));
  v_account text := trim(coalesce(p_payout_account, ''));
  v_note text := left(trim(coalesce(p_note, '')), 400);
  v_key text := trim(coalesce(p_idempotency_key, ''));
  v_wd_number text;
  v_attempt integer := 0;
  v_txn_id uuid;
  v_constraint text;
begin
  if v_user_id is null then
    raise exception 'Authentication required.';
  end if;

  -- Lock profiles row FOR SHARE FIRST (matches Migration 015 lock order:
  -- profiles -> reseller_profiles) so a concurrent role/status change cannot
  -- commit between the eligibility check and the withdrawal insert.
  -- FOR SHARE blocks both FOR UPDATE and FOR NO KEY UPDATE (including role
  -- changes) while remaining compatible with concurrent FOR SHARE readers.
  select * into v_profile
  from public.profiles
  where id = v_user_id
  for share;

  if not found
     or v_profile.role is distinct from 'reseller'
     or v_profile.account_status is distinct from 'Active' then
    raise exception 'Active reseller account required.';
  end if;

  if p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') then
    raise exception 'Withdrawal amount must be a valid finite number.';
  end if;

  if p_amount <> round(p_amount, 2) then
    raise exception 'Withdrawal amount must have at most 2 decimal places.';
  end if;

  if p_amount <= 0 or p_amount > 10000000 then
    raise exception 'Withdrawal amount must be greater than 0 and at most 10,000,000.';
  end if;

  v_amount := p_amount::numeric(14, 2);

  if v_method not in ('bKash', 'Nagad', 'Rocket') then
    raise exception 'Payout method must be one of: bKash, Nagad, Rocket.';
  end if;

  if length(v_account) < 4 or length(v_account) > 120 then
    raise exception 'A valid payout account (4-120 characters) is required.';
  end if;

  if length(v_key) < 8 or length(v_key) > 120 then
    raise exception 'A valid idempotency key (8-120 characters) is required.';
  end if;

  -- Lock reseller_profiles row (same row locked by Migration 015).
  -- profiles FOR SHARE is already held above, guaranteeing role='reseller'
  -- and account_status='Active' remain true throughout this transaction.
  select * into v_reseller
  from public.reseller_profiles
  where user_id = v_user_id
  for update;

  if not found then
    raise exception 'Reseller profile not found.';
  end if;

  if v_reseller.reseller_status is distinct from 'Active' then
    raise exception 'Only active resellers can submit withdrawal requests.';
  end if;

  -- Idempotency check BEFORE balance check so legitimate retries replay cleanly.
  select * into v_existing
  from public.reseller_withdrawal_requests
  where reseller_id = v_reseller.id
    and idempotency_key = v_key;

  if found then
    if v_existing.amount <> v_amount
       or v_existing.payout_method <> v_method
       or v_existing.payout_account <> v_account then
      raise exception 'Idempotency key already used with different withdrawal details.';
    end if;

    return jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'request', to_jsonb(v_existing),
      'availableBalance', v_reseller.available_balance,
      'reservedBalance', v_reseller.reserved_balance,
      'withdrawnTotal', v_reseller.withdrawn_total
    );
  end if;

  if v_reseller.available_balance < v_amount then
    raise exception 'Insufficient available balance (%) for withdrawal request (%).',
      v_reseller.available_balance, v_amount;
  end if;

  -- Generate unique withdrawal_number without requiring extra sequence grants.
  loop
    v_attempt := v_attempt + 1;
    v_wd_number := 'WD-' || to_char(now() at time zone 'UTC', 'YYYYMMDD')
      || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    begin
      insert into public.reseller_withdrawal_requests (
        withdrawal_number, reseller_id, user_id, amount, status,
        payout_method, payout_account, note, idempotency_key
      )
      values (
        v_wd_number, v_reseller.id, v_user_id, v_amount, 'Pending',
        v_method, v_account, v_note, v_key
      )
      returning * into v_req;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint is distinct from 'reseller_withdrawal_requests_withdrawal_number_key' then
        raise;
      end if;
      if v_attempt >= 10 then
        raise exception 'Could not allocate a unique withdrawal number.';
      end if;
    end;
  end loop;

  update public.reseller_profiles
  set available_balance = available_balance - v_amount,
      reserved_balance = reserved_balance + v_amount,
      updated_at = now()
  where id = v_reseller.id
  returning * into v_reseller;

  -- Append-only reserve entry; status = Completed because reservation itself completed.
  insert into public.wallet_transactions (
    reseller_id, reference_id, transaction_type, amount, status, description
  )
  values (
    v_reseller.id,
    v_req.withdrawal_number,
    'withdrawal_reserve',
    (-v_amount)::numeric(12, 2),
    'Completed',
    left(format('Reserved for withdrawal request %s (%s: %s)', v_req.withdrawal_number, v_method, v_account), 300)
  )
  on conflict (reference_id, transaction_type) do nothing
  returning id into v_txn_id;

  if v_txn_id is null then
    raise exception 'Duplicate withdrawal reserve ledger entry for %.', v_req.withdrawal_number;
  end if;

  v_actor_name := coalesce(nullif(trim(v_profile.full_name), ''), v_profile.email, v_reseller.business_name, 'Reseller');

  -- Existing 6-column activity_logs convention.
  insert into public.activity_logs (actor_id, actor_name, actor_role, action, target, metadata)
  values (
    v_user_id,
    coalesce(v_actor_name, 'Reseller'),
    'reseller',
    'reseller_withdrawal_requested',
    v_req.withdrawal_number,
    jsonb_build_object(
      'resellerId', v_reseller.id,
      'withdrawalId', v_req.id,
      'withdrawalNumber', v_req.withdrawal_number,
      'transactionId', v_txn_id,
      'amount', v_amount,
      'payoutMethod', v_method
    )
  );

  return jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'request', to_jsonb(v_req),
    'availableBalance', v_reseller.available_balance,
    'reservedBalance', v_reseller.reserved_balance,
    'withdrawnTotal', v_reseller.withdrawn_total
  );
end;
$$;

revoke all on function public.create_reseller_withdrawal_request_atomic(numeric, text, text, text, text) from public, anon;
grant execute on function public.create_reseller_withdrawal_request_atomic(numeric, text, text, text, text) to authenticated;
