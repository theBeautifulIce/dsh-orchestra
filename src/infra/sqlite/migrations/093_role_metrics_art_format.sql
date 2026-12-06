-- Explicit format boundary for expanded role artwork and detailed model receipts.
-- Older bundles cannot safely read these formats. The supported installer uses
-- this migration version to require a snapshot rollback instead of retaining
-- a newer ledger. Signed execution history and immutable role versions stay intact.
-- Only existing, admitted framing objects need an upcast; SQL NULL stays NULL.
UPDATE fixed_roles
SET framing = json_set(framing,
      '$.card.aspect', COALESCE(json_extract(framing, '$.card.aspect'), 'portrait'),
      '$.detail.aspect', COALESCE(json_extract(framing, '$.detail.aspect'), 'portrait'),
      '$.motion', COALESCE(json_extract(framing, '$.motion'), 'none')),
    art_revision = art_revision + 1
WHERE framing IS NOT NULL
  AND json_type(framing, '$.card') = 'object'
  AND json_type(framing, '$.detail') = 'object'
  AND (json_extract(framing, '$.card.aspect') IS NULL
    OR json_extract(framing, '$.detail.aspect') IS NULL
    OR json_extract(framing, '$.motion') IS NULL);
