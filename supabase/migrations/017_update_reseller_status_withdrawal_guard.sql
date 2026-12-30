-- =============================================================================
-- Migration 017: Guard update_reseller_status_atomic() Against Pending
--                Withdrawals, Approval Bypass, and Lock-Order Deadlocks
-- TechVault E-Commerce Platform
--
-- IMPORTANT:
--   - Does NOT modify Migrations 003, 010, 015, or 016.
--   - Does NOT alter any table schema, financial balances, RLS policies,
--     storage policies, or withdrawal RPCs.
--   - Review manually before applying in Supabase SQL Editor.
--
-- Fixes applied over Migration 003:
--   1. Lock ordering aligned with Migrations 015 and 016:
--        reseller_profiles (unlocked user_id lookup)
--        -> profiles (FOR UPDATE)
--        -> reseller_profiles (FOR UPDATE)
--        -> re-verify reseller id and user_id match
--        -> (when activating a customer) reseller_applications (FOR SHARE)
--      Eliminates AB-BA deadlocks (40P01) with change_user_role_atomic() (015)
--      and create_reseller_withdrawal_request_atomic() (016).
--   2. Pending withdrawal protection (evaluated AFTER acquiring both locks):
--        - 'Rejected': BLOCKED if any 'Pending' row exists in
--          public.reseller_withdrawal_requests matching reseller_id = p_reseller_id
--          OR user_id = v_reseller.user_id. Never demotes profiles.role to
--          'customer' while pending withdrawals exist.
--        - 'Suspended': ALLOWED even when pending withdrawals exist so admins
--          can perform emergency suspensions. Leaves profiles.role unchanged
--          (resellers remain role = 'reseller') and preserves all financial
--          history and pending withdrawals untouched.
--   3. Reseller application approval protection:
--        - 'Active': When v_profile.role = 'customer', requires an existing
--          'approved' row in public.reseller_applications before activating
--          or promoting the user to 'reseller' (also preventing a 2-step
--          Pending Review/Rejected -> Suspended -> Active bypass).
--        - Legitimate emergency reactivation (reseller_status = 'Suspended'
--          with profiles.role = 'reseller') continues to work directly without
--          requiring a reseller_applications row.
--        - 'Pending Review': Preserves existing behavior without changing
--          profiles.role.
--   4. Preserves exact function signature, return JSON shape, SECURITY DEFINER,
--      fixed search_path, admin check, activity_logs convention, and grants.
-- =============================================================================

create or replace function public.update_reseller_status_atomic(
  p_reseller_id uuid,
  p_status text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_admin_id uuid := auth.uid();
  v_actor_name text;
  v_target_user_id uuid;
  v_reseller public.reseller_profiles%rowtype;
  v_profile public.profiles%rowtype;
  v_approved_app_id uuid := null;
  v_pending_withdrawals integer := 0;
  v_next_role text;
  v_role_changed boolean := false;
  v_changed_at timestamptz := now();
begin
  -- 1. Authorize active administrator caller
  if v_admin_id is null or not public.is_admin() then
    raise exception 'Permission denied: authenticated administrator access required.';
  end if;

  -- 2. Validate inputs (explicit NULL guard so NULL does not bypass NOT IN)
  if p_reseller_id is null then
    raise exception 'Reseller profile ID is required.';
  end if;

  if p_status is null or p_status not in ('Pending Review', 'Active', 'Suspended', 'Rejected') then
    raise exception 'Invalid reseller status: %', coalesce(p_status, '');
  end if;

  select coalesce(nullif(trim(full_name), ''), email, 'Admin')
  into v_actor_name
  from public.profiles
  where id = v_admin_id;

  -- 3. Lock ordering aligned with Migrations 015 and 016:
  --    Step 3a: Read target user_id from reseller_profiles WITHOUT locking.
  select user_id
  into v_target_user_id
  from public.reseller_profiles
  where id = p_reseller_id;

  if not found then
    raise exception 'Reseller profile not found.';
  end if;

  --    Step 3b: Lock profiles row FIRST (FOR UPDATE).
  select *
  into v_profile
  from public.profiles
  where id = v_target_user_id
  for update;

  if not found then
    raise exception 'Associated user profile not found.';
  end if;

  --    Step 3c: Lock reseller_profiles row SECOND (FOR UPDATE).
  select *
  into v_reseller
  from public.reseller_profiles
  where id = p_reseller_id
  for update;

  if not found then
    raise exception 'Reseller profile not found.';
  end if;

  --    Step 3d: Re-verify reseller id and user_id after acquiring both locks.
  if v_reseller.id is distinct from p_reseller_id
     or v_reseller.user_id is distinct from v_profile.id then
    raise exception 'Reseller profile association changed concurrently. Please retry.';
  end if;

  -- 4. Administrator protection
  if v_profile.role = 'admin' then
    raise exception 'Cannot modify reseller status of an administrator account.';
  end if;

  -- 5. Count pending withdrawals AFTER acquiring both locks so concurrent
  --    withdrawal creation (016) and role changes (015) serialize cleanly.
  select count(*)::integer
  into v_pending_withdrawals
  from public.reseller_withdrawal_requests
  where status = 'Pending'
    and (
      reseller_id = p_reseller_id
      or user_id = v_reseller.user_id
    );

  -- 6. Status-specific safeguards
  if p_status = 'Rejected' and v_pending_withdrawals > 0 then
    raise exception 'Cannot reject reseller while pending withdrawal requests exist (% pending). Resolve pending withdrawals first.',
      v_pending_withdrawals;
  end if;

  if p_status = 'Active' then
    if v_profile.account_status <> 'Active' then
      raise exception 'User profile must be Active before activating reseller access.';
    end if;

    -- Do not bypass reseller application approval when promoting a customer
    -- to reseller (also prevents Pending Review/Rejected -> Suspended -> Active
    -- bypasses). Normal Suspended -> Active reactivation for an existing
    -- role = 'reseller' account is unaffected.
    if v_profile.role = 'customer' then
      select id
      into v_approved_app_id
      from public.reseller_applications
      where user_id = v_profile.id
        and application_status = 'approved'
      order by reviewed_at desc nulls last, created_at desc
      limit 1
      for share;

      if not found then
        raise exception 'Cannot activate reseller access for a customer account without an approved reseller application. Review and approve the application through the reseller application workflow first.';
      end if;
    end if;
  end if;

  -- 7. Update reseller_status only (never deletes profiles or touches balances)
  update public.reseller_profiles
  set reseller_status = p_status,
      updated_at = v_changed_at
  where id = p_reseller_id;

  -- 8. Synchronize profiles.role under transaction-local trusted admin RPC flag
  --    (Re-verified inside public.enforce_profile_update_boundaries())
  --    - 'Active' + 'customer' (with approved application above) -> 'reseller'
  --    - 'Rejected' + 'reseller' (with zero pending withdrawals above) -> 'customer'
  --    - 'Suspended' -> leaves profiles.role unchanged (emergency suspension)
  --    - 'Pending Review' -> leaves profiles.role unchanged
  v_next_role := v_profile.role;

  if p_status = 'Active' and v_profile.role = 'customer' then
    v_next_role := 'reseller';
    v_role_changed := true;
    perform set_config('app.trusted_admin_rpc', 'on', true);
    update public.profiles
    set role = 'reseller',
        updated_at = v_changed_at
    where id = v_profile.id;
    perform set_config('app.trusted_admin_rpc', 'off', true);
  elsif p_status = 'Rejected' and v_profile.role = 'reseller' then
    v_next_role := 'customer';
    v_role_changed := true;
    perform set_config('app.trusted_admin_rpc', 'on', true);
    update public.profiles
    set role = 'customer',
        updated_at = v_changed_at
    where id = v_profile.id;
    perform set_config('app.trusted_admin_rpc', 'off', true);
  end if;

  -- 9. Preserve existing 6-column activity_logs convention
  insert into public.activity_logs (
    actor_id,
    actor_name,
    actor_role,
    action,
    target,
    metadata
  )
  values (
    v_admin_id,
    coalesce(v_actor_name, 'Admin'),
    'admin',
    'update_reseller_status',
    v_reseller.reseller_code,
    jsonb_build_object(
      'resellerId', p_reseller_id,
      'previousStatus', v_reseller.reseller_status,
      'nextStatus', p_status,
      'note', left(trim(coalesce(p_note, '')), 300),
      'pendingWithdrawalsCount', v_pending_withdrawals,
      'roleChanged', v_role_changed,
      'previousRole', v_profile.role,
      'newRole', v_next_role,
      'approvedApplicationId', v_approved_app_id
    )
  );

  -- 10. Preserve exact return JSON structure
  return jsonb_build_object(
    'ok', true,
    'id', p_reseller_id,
    'reseller_status', p_status
  );
end;
$$;

revoke all on function public.update_reseller_status_atomic(uuid, text, text) from public;
revoke execute on function public.update_reseller_status_atomic(uuid, text, text) from anon;
grant execute on function public.update_reseller_status_atomic(uuid, text, text) to authenticated;
