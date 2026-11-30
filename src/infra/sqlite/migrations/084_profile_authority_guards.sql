-- The authority marker exists before the first source. Row count must never
-- turn an empty profile authority into an unscoped standalone engine.
CREATE TRIGGER profile_authority_immutable_update BEFORE UPDATE ON service_meta
WHEN OLD.key='local_profile_authority_v2'
BEGIN SELECT RAISE(ABORT,'profile authority is immutable'); END;
;
CREATE TRIGGER profile_authority_immutable_delete BEFORE DELETE ON service_meta
WHEN OLD.key='local_profile_authority_v2'
BEGIN SELECT RAISE(ABORT,'profile authority is immutable'); END;
;
CREATE TRIGGER profile_no_legacy_owner BEFORE INSERT ON local_legacy_source
WHEN EXISTS(SELECT 1 FROM service_meta WHERE key='local_profile_authority_v2')
BEGIN SELECT RAISE(ABORT,'profile authority cannot adopt a legacy owner'); END;
;
CREATE TRIGGER profile_run_source_required BEFORE INSERT ON runs
WHEN EXISTS(SELECT 1 FROM service_meta WHERE key='local_profile_authority_v2')
BEGIN
  SELECT RAISE(ABORT,'profile run requires bound task') WHERE NOT EXISTS(
    SELECT 1 FROM local_task_sources WHERE task_id=NEW.task_id);
  SELECT RAISE(ABORT,'profile child task mismatch') WHERE NEW.parent_run_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM runs WHERE run_id=NEW.parent_run_id AND task_id=NEW.task_id);
END;
;
CREATE TRIGGER profile_plan_launch_source_required BEFORE INSERT ON start_run_operations
WHEN EXISTS(SELECT 1 FROM service_meta WHERE key='local_profile_authority_v2')
BEGIN
  SELECT RAISE(ABORT,'profile launch requires bound task') WHERE NOT EXISTS(
    SELECT 1 FROM local_task_sources WHERE task_id=NEW.task_id);
  SELECT RAISE(ABORT,'profile launch requires matching bound plan') WHERE EXISTS(
    SELECT 1 FROM task_plans WHERE launch_operation_id=NEW.operation_id)
    AND NOT EXISTS(SELECT 1 FROM task_plans p JOIN local_plan_sources ps USING(plan_id)
      JOIN local_task_sources ts ON ts.source_scope=ps.source_scope AND ts.task_id=NEW.task_id
      WHERE p.launch_operation_id=NEW.operation_id AND (p.owner_task_id IS NULL OR p.owner_task_id=NEW.task_id));
END;
;
CREATE TRIGGER profile_chat_plan_source_required BEFORE INSERT ON chat_task_receipts
WHEN EXISTS(SELECT 1 FROM service_meta WHERE key='local_profile_authority_v2')
BEGIN SELECT RAISE(ABORT,'profile receipt requires matching bound plan') WHERE NOT EXISTS(
  SELECT 1 FROM local_plan_sources WHERE plan_id=NEW.plan_id AND source_scope=NEW.source_scope); END;
;
CREATE TRIGGER profile_workflow_version_source_required BEFORE INSERT ON workflow_versions
WHEN EXISTS(SELECT 1 FROM service_meta WHERE key='local_profile_authority_v2')
BEGIN SELECT RAISE(ABORT,'profile workflow version requires bound workflow') WHERE NOT EXISTS(
  SELECT 1 FROM local_workflow_sources WHERE workflow_id=NEW.workflow_id); END;
