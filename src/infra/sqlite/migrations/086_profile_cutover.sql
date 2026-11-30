-- A profile authority and its directory activation are separate facts. A
-- committed activation binds the verified legacy inventory and backup set.
CREATE TRIGGER profile_cutover_immutable_update BEFORE UPDATE ON service_meta
WHEN OLD.key='local_profile_cutover_v2'
BEGIN SELECT RAISE(ABORT,'profile cutover is immutable'); END;
;
CREATE TRIGGER profile_cutover_immutable_delete BEFORE DELETE ON service_meta
WHEN OLD.key='local_profile_cutover_v2'
BEGIN SELECT RAISE(ABORT,'profile cutover is immutable'); END;
