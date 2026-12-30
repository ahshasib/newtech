-- =============================================================================
-- Migration 015: Protected Admin User Role Management RPC (Revised)
-- TechVault E-Commerce Platform
--
-- IMPORTANT:
--   Review this migration manually before applying it in Supabase SQL Editor.
--   Do NOT modify or weaken public.grant_admin_role(), public.is_admin(),
--   public.enforce_profile_update_boundaries(), public.review_reseller_application(),
--   or public.update_reseller_status_atomic().
--
-- Purpose:
--   Provides public.change_user_role_atomic(p_target_user_id, p_new_role, p_note)
--   so authenticated active administrators can safely change another user's role
--   across ('customer', 'reseller', 'admin') with:
--     - Strict admin authorization (public.is_admin())
--     - Self-role change prohibition
--     - Last active administrator protection (row-locked count check)
--     - Active account requirement for admin and reseller assignments
--     - Strict reseller workflow enforcement (NEVER bypasses reseller
--       applications or fabricates default business information):
--         * Reactivates an existing 'Suspended' reseller_profiles row only if
--           required business fields (business_name, phone, city) are populated,
--           preserving all financial and order history.
--         * Rejects reactivation of 'Pending Review' or 'Rejected' reseller
--           profiles (must go through reseller review/status workflow).
--         * If no reseller_profiles row exists, allows creation ONLY from an
--           existing 'approved' reseller_applications row whose business_name,
--           phone, and city are all non-empty.
--         * Rejects direct promotion when a reseller application is 'pending'
--           or absent, directing admins to review_reseller_application().
--     - Pending withdrawal protection blocking BOTH reseller -> customer AND
--       reseller -> admin while any 'Pending' withdrawal request exists.
--     - Immutable audit logging to public.activity_logs
-- =============================================================================

create or replace function public.change_user_role_atomic(
  p_target_user_id uuid,
  p_new_role text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_admin_id uuid := auth.uid();
  v_admin_name text;
  v_target public.profiles%rowtype;
  v_reseller public.reseller_profiles%rowtype;
  v_approved_app public.reseller_applications%rowtype;
  v_pending_app_id uuid := null;
  v_new_role text := lower(trim(coalesce(p_new_role, '')));
  v_note text := left(trim(coalesce(p_note, '')), 300);
  v_active_admin_count integer := 0;
  v_pending_withdrawals integer := 0;
  v_reseller_status_action text := 'none';
  v_reseller_id uuid := null;
  v_approved_app_id uuid := null;
  v_reseller_code text;
  v_code_attempt integer := 0;
  v_constraint_name text;
  v_err_detail text;
  v_changed_at timestamptz := now();
begin
  -- 1. Authorize active administrator caller
  if v_admin_id is null or not public.is_admin() then
    raise exception 'Forbidden: only authorized administrators can change user roles.';
  end if;

  -- 2. Validate inputs
  if p_target_user_id is null then
    raise exception 'Target user ID is required.';
  end if;

  if v_new_role not in ('customer', 'reseller', 'admin') then
    raise exception 'Invalid role "%". Allowed roles are: customer, reseller, admin.', coalesce(p_new_role, '');
  end if;

  if p_target_user_id = v_admin_id then
    raise exception 'Forbidden: administrators cannot modify their own role.';
  end if;

  select full_name into v_admin_name
  from public.profiles
  where id = v_admin_id;

  -- 3. Lock target profile row
  select * into v_target
  from public.profiles
  where id = p_target_user_id
  for update;

  if not found then
    raise exception 'Target user profile not found.';
  end if;

  if v_target.role = v_new_role then
    raise exception 'User already has the "%" role.', v_new_role;
  end if;

  -- 4. Require Active account status before granting elevated roles
  if v_new_role in ('admin', 'reseller') and v_target.account_status <> 'Active' then
    raise exception 'Target account must be Active before assigning the "%" role (current status: %).',
      v_new_role, v_target.account_status;
  end if;

  -- 5. Protect the last active administrator from demotion
  if v_target.role = 'admin' and v_new_role <> 'admin' then
    perform 1
    from public.profiles
    where role = 'admin'
      and account_status = 'Active'
    for update;

    select count(*)::integer into v_active_admin_count
    from public.profiles
    where role = 'admin'
      and account_status = 'Active';

    if v_active_admin_count <= 1 then
      raise exception 'Cannot demote the last active administrator.';
    end if;
  end if;

  -- 6. Handle reseller lifecycle & pending withdrawal safeguards
  if v_target.role = 'reseller' and v_new_role = 'customer' then
    -- Lock reseller profile first to serialize with withdrawal requests
    select * into v_reseller
    from public.reseller_profiles
    where user_id = p_target_user_id
    for update;

    if found then
      v_reseller_id := v_reseller.id;
    end if;

    select count(*)::integer into v_pending_withdrawals
    from public.reseller_withdrawal_requests
    where status = 'Pending'
      and (
        user_id = p_target_user_id
        or (v_reseller_id is not null and reseller_id = v_reseller_id)
      );

    if v_pending_withdrawals > 0 then
      raise exception 'Cannot demote reseller while pending withdrawal requests exist (% pending). Resolve pending withdrawals first.',
        v_pending_withdrawals;
    end if;

    if v_reseller_id is not null then
      if v_reseller.reseller_status <> 'Suspended' then
        update public.reseller_profiles
        set reseller_status = 'Suspended',
            updated_at = v_changed_at
        where id = v_reseller_id;
        v_reseller_status_action := 'suspended_preserved_history';
      else
        v_reseller_status_action := 'already_suspended_preserved_history';
      end if;
    end if;

  elsif v_target.role = 'reseller' and v_new_role = 'admin' then
    -- Lock reseller profile first to serialize with withdrawal requests
    select * into v_reseller
    from public.reseller_profiles
    where user_id = p_target_user_id
    for update;

    if found then
      v_reseller_id := v_reseller.id;
    end if;

    select count(*)::integer into v_pending_withdrawals
    from public.reseller_withdrawal_requests
    where status = 'Pending'
      and (
        user_id = p_target_user_id
        or (v_reseller_id is not null and reseller_id = v_reseller_id)
      );

    if v_pending_withdrawals > 0 then
      raise exception 'Cannot promote reseller to admin while pending withdrawal requests exist (% pending). Resolve pending withdrawals first.',
        v_pending_withdrawals;
    end if;

    if v_reseller_id is not null then
      v_reseller_status_action := 'preserved_intact';
    end if;

  elsif v_new_role = 'reseller' then
    -- Do NOT bypass reseller application approval or fabricate default business info
    select * into v_reseller
    from public.reseller_profiles
    where user_id = p_target_user_id
    for update;

    if found then
      v_reseller_id := v_reseller.id;

      if v_reseller.reseller_status = 'Active' then
        v_reseller_status_action := 'existing_active_profile';
      elsif v_reseller.reseller_status = 'Suspended' then
        if nullif(trim(v_reseller.business_name), '') is null
           or nullif(trim(v_reseller.phone), '') is null
           or nullif(trim(v_reseller.city), '') is null then
          raise exception 'Cannot reactivate reseller profile: required business information (business_name, phone, city) is incomplete on the existing reseller profile.';
        end if;

        update public.reseller_profiles
        set reseller_status = 'Active',
            updated_at = v_changed_at
        where id = v_reseller_id;
        v_reseller_status_action := 'reactivated_existing_profile';
      else
        -- 'Pending Review' or 'Rejected' profiles must go through the approval/status workflow
        raise exception 'Cannot assign reseller role while the existing reseller profile status is "%". Use the reseller application approval workflow instead.',
          v_reseller.reseller_status;
      end if;
    else
      -- Check for an existing approved reseller application with complete business info
      select * into v_approved_app
      from public.reseller_applications
      where user_id = p_target_user_id
        and application_status = 'approved'
      order by reviewed_at desc nulls last, created_at desc
      limit 1
      for update;

      if found then
        if nullif(trim(v_approved_app.business_name), '') is null
           or nullif(trim(v_approved_app.phone), '') is null
           or nullif(trim(v_approved_app.city), '') is null then
          raise exception 'Cannot promote user to reseller: the approved reseller application (%) is missing required business information (business_name, phone, or city).',
            v_approved_app.id;
        end if;

        v_approved_app_id := v_approved_app.id;

        loop
          v_code_attempt := v_code_attempt + 1;
          v_reseller_code := 'TVR-' || upper(
            substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
            || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4)
          );

          begin
            insert into public.reseller_profiles (
              user_id,
              reseller_code,
              business_name,
              phone,
              city,
              reseller_status
            )
            values (
              p_target_user_id,
              v_reseller_code,
              trim(v_approved_app.business_name),
              trim(v_approved_app.phone),
              trim(v_approved_app.city),
              'Active'
            )
            returning id into v_reseller_id;
            v_reseller_status_action := 'created_from_approved_application';
            exit;
          exception when unique_violation then
            get stacked diagnostics
              v_constraint_name = constraint_name,
              v_err_detail = pg_exception_detail;
            if v_code_attempt >= 10
               or (
                 coalesce(v_constraint_name, '') <> 'reseller_profiles_reseller_code_key'
                 and coalesce(v_err_detail, '') not ilike '%(reseller_code)%'
               ) then
              raise;
            end if;
          end;
        end loop;
      else
        -- No reseller_profiles row and no approved reseller_applications row
        select id into v_pending_app_id
        from public.reseller_applications
        where user_id = p_target_user_id
          and application_status = 'pending'
        limit 1;

        if v_pending_app_id is not null then
          raise exception 'Cannot promote user to reseller directly while a reseller application is pending (application ID: %). Review and approve it through the reseller application workflow first.',
            v_pending_app_id;
        end if;

        raise exception 'Cannot promote user to reseller without an approved reseller application or an existing suspended reseller profile. Have the user submit a reseller application and approve it first.';
      end if;
    end if;
  end if;

  -- 7. Update profile role under transaction-local trusted admin RPC flag
  -- (Re-verified inside public.enforce_profile_update_boundaries())
  perform set_config('app.trusted_admin_rpc', 'on', true);
  update public.profiles
  set role = v_new_role,
      updated_at = v_changed_at
  where id = p_target_user_id;
  perform set_config('app.trusted_admin_rpc', 'off', true);

  -- 8. Record immutable audit log entry
  insert into public.activity_logs (
    actor_id,
    actor_name,
    actor_role,
    action,
    target,
    description,
    target_type,
    target_id,
    metadata
  )
  values (
    v_admin_id,
    coalesce(nullif(trim(v_admin_name), ''), 'Admin'),
    'admin',
    'change_user_role',
    v_target.email,
    'Changed role for '
      || coalesce(nullif(trim(v_target.full_name), ''), v_target.email)
      || ' from ' || v_target.role || ' to ' || v_new_role,
    'profile',
    v_target.id::text,
    jsonb_build_object(
      'previousRole', v_target.role,
      'newRole', v_new_role,
      'note', v_note,
      'changedAt', v_changed_at,
      'resellerId', v_reseller_id,
      'approvedApplicationId', v_approved_app_id,
      'resellerStatusAction', v_reseller_status_action,
      'pendingWithdrawalsCount', v_pending_withdrawals
    )
  );

  return jsonb_build_object(
    'ok', true,
    'userId', v_target.id,
    'email', v_target.email,
    'previousRole', v_target.role,
    'newRole', v_new_role,
    'resellerId', v_reseller_id,
    'approvedApplicationId', v_approved_app_id,
    'resellerStatusAction', v_reseller_status_action,
    'pendingWithdrawalsCount', v_pending_withdrawals
  );
end;
$$;

revoke all on function public.change_user_role_atomic(uuid, text, text) from public, anon;
grant execute on function public.change_user_role_atomic(uuid, text, text) to authenticated;
