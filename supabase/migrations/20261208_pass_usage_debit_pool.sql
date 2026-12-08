-- DI21-E-FU5 — durable debit_pool / household_id on pass_usage.
-- Distinguishes personal PASS debits from household shared-pool debits so
-- stamp recovery cannot treat a partner's personal spend as shared-pool proof.
-- Additive only.

ALTER TABLE public.pass_usage
  ADD COLUMN IF NOT EXISTS debit_pool TEXT;

ALTER TABLE public.pass_usage
  DROP CONSTRAINT IF EXISTS pass_usage_debit_pool_check;

ALTER TABLE public.pass_usage
  ADD CONSTRAINT pass_usage_debit_pool_check
  CHECK (debit_pool IS NULL OR debit_pool IN ('personal', 'household_shared'));

ALTER TABLE public.pass_usage
  ADD COLUMN IF NOT EXISTS household_id UUID;

CREATE INDEX IF NOT EXISTS pass_usage_household_ref_idx
  ON public.pass_usage (household_id, product, ref_id)
  WHERE household_id IS NOT NULL AND debit_pool = 'household_shared';

-- Personal consume: always mark debit_pool = personal
CREATE OR REPLACE FUNCTION public.consume_user_pass(
  target_user_id UUID,
  target_product TEXT,
  target_ref_id TEXT,
  usage_desc TEXT DEFAULT NULL
)
RETURNS TABLE(
  ok BOOLEAN,
  reason TEXT,
  balance_after INT,
  flex_after INT,
  sub_after INT,
  carryover_after INT,
  pass_source TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  f INT;
  s INT;
  c INT;
  src TEXT;
BEGIN
  IF target_product NOT IN ('atmos', 'pivot', 'match', 'syncro', 'glyph') THEN
    RETURN QUERY SELECT FALSE, 'invalid_product', 0, 0, 0, 0, NULL::TEXT;
    RETURN;
  END IF;

  IF target_ref_id IS NULL OR length(trim(target_ref_id)) = 0 THEN
    RETURN QUERY SELECT FALSE, 'invalid_ref', 0, 0, 0, 0, NULL::TEXT;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.pass_usage
    WHERE user_id = target_user_id AND product = target_product AND ref_id = target_ref_id
  ) THEN
    SELECT flex_balance, sub_balance, COALESCE(sub_carryover, 0) INTO f, s, c
    FROM public.user_passes WHERE user_id = target_user_id;
    RETURN QUERY SELECT TRUE, 'already_consumed',
      COALESCE(f, 0) + COALESCE(s, 0) + COALESCE(c, 0),
      COALESCE(f, 0), COALESCE(s, 0), COALESCE(c, 0), NULL::TEXT;
    RETURN;
  END IF;

  SELECT flex_balance, sub_balance, COALESCE(sub_carryover, 0)
  INTO f, s, c
  FROM public.user_passes
  WHERE user_id = target_user_id
  FOR UPDATE;

  f := COALESCE(f, 0);
  s := COALESCE(s, 0);
  c := COALESCE(c, 0);

  IF (f + s + c) < 1 THEN
    RETURN QUERY SELECT FALSE, 'insufficient_balance', 0, f, s, c, NULL::TEXT;
    RETURN;
  END IF;

  IF c >= 1 THEN
    c := c - 1;
    src := 'carryover';
  ELSIF s >= 1 THEN
    s := s - 1;
    src := 'sub';
  ELSE
    f := f - 1;
    src := 'flex';
  END IF;

  UPDATE public.user_passes
  SET
    flex_balance = f,
    sub_balance = s,
    sub_carryover = c,
    carryover_source_plan = CASE WHEN c = 0 THEN NULL ELSE carryover_source_plan END,
    pass_balance = f + s + c,
    updated_at = NOW()
  WHERE user_id = target_user_id;

  INSERT INTO public.pass_usage (
    user_id, product, ref_id, description, pass_source, debit_pool, household_id
  )
  VALUES (
    target_user_id, target_product, target_ref_id, usage_desc, src, 'personal', NULL
  );

  RETURN QUERY SELECT TRUE, 'consumed', f + s + c, f, s, c, src;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_user_pass(UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_user_pass(UUID, TEXT, TEXT, TEXT) TO service_role;

-- Household consume: shared pool → debit_pool=household_shared + household_id;
-- personal flex fallback → debit_pool=personal (peer must NOT recover from this).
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
  pass_source TEXT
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
BEGIN
  IF target_product NOT IN ('atmos', 'pivot', 'match', 'syncro', 'glyph') THEN
    RETURN QUERY SELECT FALSE, 'invalid_product', 0, NULL::TEXT;
    RETURN;
  END IF;

  IF target_ref_id IS NULL OR length(trim(target_ref_id)) = 0 THEN
    RETURN QUERY SELECT FALSE, 'invalid_ref', 0, NULL::TEXT;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.pass_usage
    WHERE user_id = target_user_id
      AND product = target_product
      AND ref_id = target_ref_id
  ) THEN
    SELECT u.debit_pool INTO existing_pool
    FROM public.pass_usage u
    WHERE u.user_id = target_user_id
      AND u.product = target_product
      AND u.ref_id = target_ref_id
    LIMIT 1;
    SELECT h.shared_sub_balance INTO flex_cur
    FROM public.pass_households h WHERE h.id = target_household_id;
    IF existing_pool = 'household_shared' THEN
      RETURN QUERY SELECT TRUE, 'already_consumed', COALESCE(flex_cur, 0), 'household'::TEXT;
    ELSE
      RETURN QUERY SELECT TRUE, 'already_consumed', COALESCE(flex_cur, 0), 'flex'::TEXT;
    END IF;
    RETURN;
  END IF;

  SELECT * INTO hh
  FROM public.pass_households
  WHERE id = target_household_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, 'household_not_found', 0, NULL::TEXT;
    RETURN;
  END IF;

  IF hh.status NOT IN ('pending_partner', 'active') THEN
    RETURN QUERY SELECT FALSE, 'household_inactive', COALESCE(hh.shared_sub_balance, 0), NULL::TEXT;
    RETURN;
  END IF;

  IF target_user_id IS DISTINCT FROM hh.seat_a_user_id
     AND target_user_id IS DISTINCT FROM hh.seat_b_user_id THEN
    RETURN QUERY SELECT FALSE, 'not_household_member', COALESCE(hh.shared_sub_balance, 0), NULL::TEXT;
    RETURN;
  END IF;

  -- Prefer shared sub pool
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

    RETURN QUERY SELECT TRUE, 'consumed', hh.shared_sub_balance - 1, 'household'::TEXT;
    RETURN;
  END IF;

  -- Fallback: user's personal flex — NOT a shared-pool debit
  SELECT flex_balance INTO flex_cur
  FROM public.user_passes
  WHERE user_id = target_user_id
  FOR UPDATE;

  IF flex_cur IS NULL OR flex_cur < 1 THEN
    RETURN QUERY SELECT FALSE, 'insufficient_balance', COALESCE(hh.shared_sub_balance, 0), NULL::TEXT;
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

  RETURN QUERY SELECT TRUE, 'consumed', total_after, 'flex'::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_household_pass(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_household_pass(UUID, UUID, TEXT, TEXT, TEXT) TO service_role;
