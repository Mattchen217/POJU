-- DI21-E-FU6 — bind consume_household_pass already_consumed to original household_id.
-- A prior H1 household_shared debit must not be re-attributed as H2 shared-pool success.

DROP FUNCTION IF EXISTS public.consume_household_pass(UUID, UUID, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.consume_household_pass(
  target_household_id UUID,
  target_user_id UUID,
  target_product TEXT,
  target_ref_id TEXT,
  usage_desc TEXT DEFAULT NULL
)
RETURNS TABLE(
  ok BOOLEAN,
  reason TEXT,
  balance_after INT,
  pass_source TEXT,
  debit_household_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hh public.pass_households%ROWTYPE;
  flex_cur INT;
  total_after INT;
  existing_pool TEXT;
  existing_hh UUID;
BEGIN
  IF target_product NOT IN ('atmos', 'pivot', 'match', 'syncro', 'glyph') THEN
    RETURN QUERY SELECT FALSE, 'invalid_product', 0, NULL::TEXT, NULL::UUID;
    RETURN;
  END IF;

  IF target_ref_id IS NULL OR length(trim(target_ref_id)) = 0 THEN
    RETURN QUERY SELECT FALSE, 'invalid_ref', 0, NULL::TEXT, NULL::UUID;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.pass_usage
    WHERE user_id = target_user_id
      AND product = target_product
      AND ref_id = target_ref_id
  ) THEN
    SELECT u.debit_pool, u.household_id
      INTO existing_pool, existing_hh
    FROM public.pass_usage u
    WHERE u.user_id = target_user_id
      AND u.product = target_product
      AND u.ref_id = target_ref_id
    LIMIT 1;

    SELECT h.shared_sub_balance INTO flex_cur
    FROM public.pass_households h WHERE h.id = target_household_id;

    -- Only same-household shared debits count as current-household shared.
    IF existing_pool = 'household_shared'
       AND existing_hh IS NOT NULL
       AND existing_hh = target_household_id THEN
      RETURN QUERY SELECT TRUE, 'already_consumed', COALESCE(flex_cur, 0),
        'household'::TEXT, existing_hh;
    ELSE
      -- Personal prior debit, foreign-household shared, or unmarked legacy row:
      -- already paid for the payer, but NOT attributable to this household pool.
      RETURN QUERY SELECT TRUE, 'already_consumed', COALESCE(flex_cur, 0),
        'flex'::TEXT, NULL::UUID;
    END IF;
    RETURN;
  END IF;

  SELECT * INTO hh
  FROM public.pass_households
  WHERE id = target_household_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, 'household_not_found', 0, NULL::TEXT, NULL::UUID;
    RETURN;
  END IF;

  IF hh.status NOT IN ('pending_partner', 'active') THEN
    RETURN QUERY SELECT FALSE, 'household_inactive', COALESCE(hh.shared_sub_balance, 0),
      NULL::TEXT, NULL::UUID;
    RETURN;
  END IF;

  IF target_user_id IS DISTINCT FROM hh.seat_a_user_id
     AND target_user_id IS DISTINCT FROM hh.seat_b_user_id THEN
    RETURN QUERY SELECT FALSE, 'not_household_member', COALESCE(hh.shared_sub_balance, 0),
      NULL::TEXT, NULL::UUID;
    RETURN;
  END IF;

  IF hh.shared_sub_balance >= 1 THEN
    UPDATE public.pass_households
    SET shared_sub_balance = shared_sub_balance - 1,
        updated_at = NOW()
    WHERE id = target_household_id;

    INSERT INTO public.pass_usage (
      user_id, product, ref_id, description, pass_source, debit_pool, household_id
    )
    VALUES (
      target_user_id,
      target_product,
      target_ref_id,
      usage_desc,
      'sub',
      'household_shared',
      target_household_id
    );

    RETURN QUERY SELECT TRUE, 'consumed', hh.shared_sub_balance - 1,
      'household'::TEXT, target_household_id;
    RETURN;
  END IF;

  SELECT flex_balance INTO flex_cur
  FROM public.user_passes
  WHERE user_id = target_user_id
  FOR UPDATE;

  IF flex_cur IS NULL OR flex_cur < 1 THEN
    RETURN QUERY SELECT FALSE, 'insufficient_balance', COALESCE(hh.shared_sub_balance, 0),
      NULL::TEXT, NULL::UUID;
    RETURN;
  END IF;

  UPDATE public.user_passes
  SET flex_balance = flex_balance - 1,
      pass_balance = GREATEST(0, COALESCE(pass_balance, 0) - 1),
      updated_at = NOW()
  WHERE user_id = target_user_id;

  INSERT INTO public.pass_usage (
    user_id, product, ref_id, description, pass_source, debit_pool, household_id
  )
  VALUES (
    target_user_id, target_product, target_ref_id, usage_desc, 'flex', 'personal', NULL
  );

  SELECT COALESCE(shared_sub_balance, 0) INTO total_after
  FROM public.pass_households WHERE id = target_household_id;

  RETURN QUERY SELECT TRUE, 'consumed', total_after, 'flex'::TEXT, NULL::UUID;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_household_pass(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_household_pass(UUID, UUID, TEXT, TEXT, TEXT) TO service_role;
