-- Birthdays need only month/day, not a birth year. Keep this private.
CREATE TABLE IF NOT EXISTS birthday_profiles (
  user_id text PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
  month integer NOT NULL,
  day integer NOT NULL,
  CONSTRAINT birthday_profile_valid CHECK (
    month BETWEEN 1 AND 12 AND day BETWEEN 1 AND
      CASE month WHEN 2 THEN 29 WHEN 4 THEN 30 WHEN 6 THEN 30
        WHEN 9 THEN 30 WHEN 11 THEN 30 ELSE 31 END
  )
);
ALTER TABLE public.items ADD COLUMN IF NOT EXISTS occasion_completed_at timestamp;

CREATE OR REPLACE FUNCTION public.registry_birthday_in_year(y integer, m integer, d integer)
RETURNS date LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT make_date(y, m, 1) + (least(d, extract(day from
    (make_date(y, m, 1) + interval '1 month - 1 day'))::integer) - 1)
$$;

-- Catch up before reading active wishlists, without a separate scheduled job.
-- Keep purchased gifts and history, with no notification or destructive delete.
CREATE OR REPLACE FUNCTION public.registry_complete_occasion_gifts(viewer_id text, local_day date)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  target_ids text[];
BEGIN
  -- Claim writers lock their item too. Recheck after acquiring locks.
  SELECT array_agg(candidate.id) INTO target_ids FROM (
    SELECT i.id FROM public.items i
    JOIN public.lists l ON l.id = i.list_id
    LEFT JOIN public.birthday_profiles b ON b.user_id = l.owner_user_id
    WHERE i.occasion_completed_at IS NULL AND l.kind = 'wishlist'
      AND (l.occasion = 'christmas' OR (l.occasion = 'birthday' AND b.user_id IS NOT NULL))
      AND (l.owner_user_id = viewer_id OR EXISTS (
        SELECT 1 FROM public.member m WHERE m.organization_id = l.organization_id AND m.user_id = viewer_id
      ) OR EXISTS (
        SELECT 1 FROM public.claims c WHERE c.item_id = i.id AND c.buyer_user_id = viewer_id
      ))
      AND (SELECT count(*) FROM public.claims c WHERE c.item_id = i.id AND c.state = 'purchased') >= greatest(i.quantity, 1)
      AND NOT EXISTS (SELECT 1 FROM public.claims c WHERE c.item_id = i.id AND c.state <> 'purchased')
    ORDER BY i.id FOR UPDATE OF i
  ) candidate;
  IF target_ids IS NULL THEN RETURN; END IF;

  WITH cutoff AS (
    SELECT i.id, greatest(i.quantity, 1) AS qty,
      CASE l.occasion
        WHEN 'christmas' THEN CASE WHEN local_day >= make_date(extract(year from local_day)::integer, 12, 25)
          THEN make_date(extract(year from local_day)::integer, 12, 25)
          ELSE make_date(extract(year from local_day)::integer - 1, 12, 25) END
        WHEN 'birthday' THEN CASE WHEN local_day > public.registry_birthday_in_year(extract(year from local_day)::integer, b.month, b.day)
          THEN public.registry_birthday_in_year(extract(year from local_day)::integer, b.month, b.day)
          ELSE public.registry_birthday_in_year(extract(year from local_day)::integer - 1, b.month, b.day) END
      END AS occasion_day
    FROM public.items i JOIN public.lists l ON l.id = i.list_id
    LEFT JOIN public.birthday_profiles b ON b.user_id = l.owner_user_id
    WHERE i.id = ANY(target_ids) AND i.occasion_completed_at IS NULL AND l.kind = 'wishlist'
  )
  UPDATE public.items i SET occasion_completed_at = clock_timestamp() AT TIME ZONE 'UTC'
  FROM cutoff f WHERE i.id = f.id AND f.occasion_day IS NOT NULL
    AND (SELECT count(*) FROM public.claims c WHERE c.item_id = i.id AND c.state = 'purchased') >= f.qty
    AND NOT EXISTS (SELECT 1 FROM public.claims c WHERE c.item_id = i.id AND (
      c.state <> 'purchased' OR ((c.updated_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/New_York')::date > f.occasion_day
    ));
END
$$;
REVOKE ALL ON FUNCTION public.registry_complete_occasion_gifts(text, date) FROM PUBLIC;
