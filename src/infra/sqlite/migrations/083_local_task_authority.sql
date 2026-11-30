-- Task identity carries source provenance independently of the currently selected session.
-- Old single-source ledgers are adopted ONLY after their signed owner has been checked
-- under the writer lock. Non-Desktop ledgers do not acquire an implicit local owner.
CREATE TABLE local_execution_sources (
  source_scope TEXT PRIMARY KEY CHECK(length(source_scope)=64 AND source_scope NOT GLOB '*[^0-9a-f]*'),
  workspace_id TEXT NOT NULL CHECK(length(workspace_id)>0),
  workspace_path TEXT NOT NULL CHECK(length(workspace_path)>0),
  source_session_id TEXT NOT NULL CHECK(length(source_session_id)>0)
);
;
CREATE TABLE local_legacy_source (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  source_scope TEXT NOT NULL REFERENCES local_execution_sources(source_scope)
);
;
CREATE TABLE local_task_sources (
  task_id TEXT PRIMARY KEY REFERENCES tasks(task_id),
  source_scope TEXT NOT NULL REFERENCES local_execution_sources(source_scope)
);
;
CREATE INDEX local_task_sources_by_source ON local_task_sources(source_scope,task_id);
;
CREATE TABLE local_plan_sources (
  plan_id TEXT PRIMARY KEY REFERENCES task_plans(plan_id),
  source_scope TEXT NOT NULL REFERENCES local_execution_sources(source_scope)
);
;
CREATE INDEX local_plan_sources_by_source ON local_plan_sources(source_scope,plan_id);
;
CREATE TRIGGER local_execution_sources_immutable_update BEFORE UPDATE ON local_execution_sources
BEGIN SELECT RAISE(ABORT,'local execution source is immutable'); END;
;
CREATE TRIGGER local_execution_sources_immutable_delete BEFORE DELETE ON local_execution_sources
BEGIN SELECT RAISE(ABORT,'local execution source is immutable'); END;
;
CREATE TRIGGER local_legacy_source_immutable_update BEFORE UPDATE ON local_legacy_source
BEGIN SELECT RAISE(ABORT,'local legacy authority is immutable'); END;
;
CREATE TRIGGER local_legacy_source_immutable_delete BEFORE DELETE ON local_legacy_source
BEGIN SELECT RAISE(ABORT,'local legacy authority is immutable'); END;
;
CREATE TRIGGER local_task_sources_immutable_update BEFORE UPDATE ON local_task_sources
BEGIN SELECT RAISE(ABORT,'task source is immutable'); END;
;
CREATE TRIGGER local_task_sources_immutable_delete BEFORE DELETE ON local_task_sources
BEGIN SELECT RAISE(ABORT,'task source is immutable'); END;
;
CREATE TRIGGER local_plan_sources_immutable_update BEFORE UPDATE ON local_plan_sources
BEGIN SELECT RAISE(ABORT,'plan source is immutable'); END;
;
CREATE TRIGGER local_plan_sources_immutable_delete BEFORE DELETE ON local_plan_sources
BEGIN SELECT RAISE(ABORT,'plan source is immutable'); END;
;
-- In legacy mode all production task creation paths (reserve/start/trigger) and
-- plan creation paths (including material revisions) are covered in their own
-- transactions. A future shared engine must bind each row explicitly.
CREATE TRIGGER local_legacy_task_source AFTER INSERT ON tasks
WHEN EXISTS(SELECT 1 FROM local_legacy_source)
BEGIN
  INSERT INTO local_task_sources(task_id,source_scope)
    SELECT NEW.task_id,source_scope FROM local_legacy_source;
END;
;
CREATE TRIGGER local_legacy_plan_source AFTER INSERT ON task_plans
WHEN EXISTS(SELECT 1 FROM local_legacy_source)
BEGIN
  INSERT INTO local_plan_sources(plan_id,source_scope)
    SELECT NEW.plan_id,source_scope FROM local_legacy_source;
  SELECT RAISE(ABORT,'reserved task source mismatch') WHERE NEW.owner_task_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM local_task_sources t JOIN local_plan_sources p ON p.source_scope=t.source_scope
      WHERE t.task_id=NEW.owner_task_id AND p.plan_id=NEW.plan_id);
END;
;
-- A local plan cannot be launched as a different task or through a different
-- origin, including through a stale operation receipt.
CREATE TRIGGER local_plan_launch_source BEFORE INSERT ON start_run_operations
WHEN EXISTS(SELECT 1 FROM task_plans p JOIN local_plan_sources s USING(plan_id)
  WHERE p.launch_operation_id=NEW.operation_id)
BEGIN
  SELECT RAISE(ABORT,'local plan launch source mismatch') WHERE NOT EXISTS(
    SELECT 1 FROM task_plans p JOIN local_plan_sources ps USING(plan_id)
    JOIN local_task_sources ts ON ts.task_id=NEW.task_id AND ts.source_scope=ps.source_scope
    JOIN runs r ON r.run_id=NEW.run_id AND r.task_id=NEW.task_id
    WHERE p.launch_operation_id=NEW.operation_id AND (p.owner_task_id IS NULL OR p.owner_task_id=NEW.task_id)
  );
END;
;
CREATE TRIGGER local_chat_plan_source BEFORE INSERT ON chat_task_receipts
WHEN EXISTS(SELECT 1 FROM local_plan_sources WHERE plan_id=NEW.plan_id)
BEGIN
  SELECT RAISE(ABORT,'local chat plan source mismatch') WHERE NOT EXISTS(
    SELECT 1 FROM local_plan_sources WHERE plan_id=NEW.plan_id AND source_scope=NEW.source_scope);
END;
;
CREATE TRIGGER local_bound_run_task_immutable BEFORE UPDATE OF task_id ON runs
WHEN OLD.task_id IS NOT NEW.task_id AND EXISTS(SELECT 1 FROM local_task_sources WHERE task_id=OLD.task_id OR task_id=NEW.task_id)
BEGIN SELECT RAISE(ABORT,'local run task is immutable'); END;
;
CREATE TRIGGER local_bound_node_run_immutable BEFORE UPDATE OF run_id ON node_runs
WHEN OLD.run_id IS NOT NEW.run_id AND EXISTS(SELECT 1 FROM runs r JOIN local_task_sources t USING(task_id) WHERE r.run_id=OLD.run_id OR r.run_id=NEW.run_id)
BEGIN SELECT RAISE(ABORT,'local node run is immutable'); END;
;
-- Explicit binding in a shared database must obey the same rule as legacy insert.
CREATE TRIGGER local_plan_source_owner_check BEFORE INSERT ON local_plan_sources
WHEN EXISTS(SELECT 1 FROM task_plans WHERE plan_id=NEW.plan_id AND owner_task_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT,'reserved task source mismatch') WHERE NOT EXISTS(
    SELECT 1 FROM task_plans p JOIN local_task_sources t ON t.task_id=p.owner_task_id
      WHERE p.plan_id=NEW.plan_id AND t.source_scope=NEW.source_scope);
END;
;
-- Registered sources distinguish Desktop authority from standalone service ledgers.
-- Once local authority exists, an unbound task cannot acquire a run, including
-- via recovery, trigger, subworkflow or direct SQL insertion in a production path.
CREATE TRIGGER local_run_source_required BEFORE INSERT ON runs
WHEN EXISTS(SELECT 1 FROM local_execution_sources)
BEGIN
  SELECT RAISE(ABORT,'local run requires bound task') WHERE NOT EXISTS(
    SELECT 1 FROM local_task_sources WHERE task_id=NEW.task_id);
  SELECT RAISE(ABORT,'local child task mismatch') WHERE NEW.parent_run_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM runs WHERE run_id=NEW.parent_run_id AND task_id=NEW.task_id);
END;
;
CREATE TRIGGER local_child_task_required BEFORE UPDATE OF parent_run_id ON runs
WHEN NEW.parent_run_id IS NOT NULL AND EXISTS(SELECT 1 FROM local_execution_sources)
BEGIN
  SELECT RAISE(ABORT,'local child task mismatch') WHERE NOT EXISTS(
    SELECT 1 FROM runs WHERE run_id=NEW.parent_run_id AND task_id=NEW.task_id);
END;
;
-- Workflow publication provenance is separate from the execution grant. A
-- reusable definition belongs to its workspace, not its publishing session.
CREATE TABLE local_workflow_sources (
  workflow_id TEXT PRIMARY KEY REFERENCES workflows(workflow_id),
  source_scope TEXT NOT NULL REFERENCES local_execution_sources(source_scope)
);
;
CREATE INDEX local_workflow_sources_by_source ON local_workflow_sources(source_scope,workflow_id);
;
CREATE TRIGGER local_workflow_source_immutable_update BEFORE UPDATE ON local_workflow_sources
BEGIN SELECT RAISE(ABORT,'workflow source is immutable'); END;
;
CREATE TRIGGER local_workflow_source_immutable_delete BEFORE DELETE ON local_workflow_sources
BEGIN SELECT RAISE(ABORT,'workflow source is immutable'); END;
;
CREATE TRIGGER local_legacy_workflow_source AFTER INSERT ON workflows
WHEN EXISTS(SELECT 1 FROM local_legacy_source)
BEGIN
  INSERT INTO local_workflow_sources SELECT NEW.workflow_id,source_scope FROM local_legacy_source;
END;
;
CREATE TRIGGER local_workflow_task_source_check BEFORE INSERT ON local_workflow_sources
WHEN EXISTS(SELECT 1 FROM workflows WHERE workflow_id=NEW.workflow_id AND scope='task_local')
BEGIN
  SELECT RAISE(ABORT,'workflow task owner source mismatch') WHERE NOT EXISTS(
    SELECT 1 FROM workflows w JOIN local_task_sources s ON s.task_id=w.owner_task_id
      WHERE w.workflow_id=NEW.workflow_id AND s.source_scope=NEW.source_scope);
END;
;
CREATE TRIGGER local_bound_workflow_scope_immutable BEFORE UPDATE OF scope,owner_task_id ON workflows
WHEN (OLD.scope IS NOT NEW.scope OR OLD.owner_task_id IS NOT NEW.owner_task_id)
 AND EXISTS(SELECT 1 FROM local_workflow_sources WHERE workflow_id=OLD.workflow_id)
BEGIN SELECT RAISE(ABORT,'local workflow scope is immutable'); END;
;
-- Migration provenance records only immutable published definitions. It is not
-- an approval and contains no tool authorization, credential or execution state.
CREATE TABLE local_imported_workflow_versions (
  workflow_id TEXT NOT NULL,
  version TEXT NOT NULL,
  source_scope TEXT NOT NULL REFERENCES local_execution_sources(source_scope),
  content_hash TEXT NOT NULL,
  source_epoch INTEGER NOT NULL,
  source_as_of_seq INTEGER NOT NULL,
  PRIMARY KEY(workflow_id,version),
  FOREIGN KEY(workflow_id,version) REFERENCES workflow_versions(workflow_id,version)
);
;
CREATE TRIGGER local_imported_workflow_immutable_update BEFORE UPDATE ON local_imported_workflow_versions
BEGIN SELECT RAISE(ABORT,'import provenance is immutable'); END;
;
CREATE TRIGGER local_imported_workflow_immutable_delete BEFORE DELETE ON local_imported_workflow_versions
BEGIN SELECT RAISE(ABORT,'import provenance is immutable'); END;
;
CREATE TRIGGER local_run_publication_workspace BEFORE INSERT ON runs
WHEN EXISTS(SELECT 1 FROM local_execution_sources) AND EXISTS(SELECT 1 FROM workflows WHERE workflow_id=NEW.workflow_id)
BEGIN
  SELECT RAISE(ABORT,'local run publication workspace mismatch') WHERE NOT EXISTS(
    SELECT 1 FROM local_task_sources ts JOIN local_execution_sources es ON es.source_scope=ts.source_scope
      JOIN local_workflow_sources ws ON ws.workflow_id=NEW.workflow_id
      JOIN local_execution_sources wsource ON wsource.source_scope=ws.source_scope
      JOIN workflows w ON w.workflow_id=ws.workflow_id
      WHERE ts.task_id=NEW.task_id AND es.workspace_id=wsource.workspace_id AND es.workspace_path=wsource.workspace_path
      AND (w.scope='reusable' OR (w.scope='task_local' AND w.owner_task_id=NEW.task_id)));
END;
;
CREATE TRIGGER local_chat_plan_source_update BEFORE UPDATE OF plan_id ON chat_task_receipts
WHEN EXISTS(SELECT 1 FROM local_execution_sources)
BEGIN
  SELECT RAISE(ABORT,'local chat plan source mismatch') WHERE NOT EXISTS(
    SELECT 1 FROM local_plan_sources WHERE plan_id=NEW.plan_id AND source_scope=NEW.source_scope);
END;
;
CREATE TRIGGER local_plan_revision_source BEFORE INSERT ON task_plan_draft_end
WHEN NEW.successor_id IS NOT NULL AND EXISTS(SELECT 1 FROM local_execution_sources)
BEGIN
  SELECT RAISE(ABORT,'local plan revision source mismatch') WHERE NOT EXISTS(
    SELECT 1 FROM local_plan_sources p JOIN local_plan_sources s ON s.source_scope=p.source_scope
      WHERE p.plan_id=NEW.plan_id AND s.plan_id=NEW.successor_id);
END;
