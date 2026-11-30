-- Immutable publication content may be identical in independently authorized
-- workspaces. Membership never grants task execution or source credentials.
-- Each extra workspace is independently proven from a frozen legacy ledger.
CREATE TABLE local_equivalent_workflow_sources (
  workflow_id TEXT NOT NULL REFERENCES local_workflow_sources(workflow_id),
  source_scope TEXT NOT NULL REFERENCES local_execution_sources(source_scope),
  source_epoch INTEGER NOT NULL,
  source_as_of_seq INTEGER NOT NULL,
  PRIMARY KEY(workflow_id,source_scope)
);
;
CREATE TRIGGER local_equivalent_source_insert_guard BEFORE INSERT ON local_equivalent_workflow_sources
BEGIN
  SELECT RAISE(ABORT,'equivalent publication requires immutable reusable imported versions') WHERE NOT EXISTS(
    SELECT 1 FROM workflows w JOIN local_workflow_sources s USING(workflow_id)
    WHERE w.workflow_id=NEW.workflow_id AND w.scope='reusable' AND w.current_version IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM workflow_drafts d WHERE d.workflow_id=w.workflow_id)
      AND EXISTS(SELECT 1 FROM local_imported_workflow_versions v WHERE v.workflow_id=w.workflow_id)
      AND NOT EXISTS(SELECT 1 FROM workflow_versions v WHERE v.workflow_id=w.workflow_id AND NOT EXISTS(
        SELECT 1 FROM local_imported_workflow_versions i WHERE i.workflow_id=v.workflow_id AND i.version=v.version AND i.content_hash=v.content_hash)));
END;
;
CREATE TRIGGER local_equivalent_source_update BEFORE UPDATE ON local_equivalent_workflow_sources
BEGIN SELECT RAISE(ABORT,'equivalent publication membership is immutable'); END;
;
CREATE TRIGGER local_equivalent_source_delete BEFORE DELETE ON local_equivalent_workflow_sources
BEGIN SELECT RAISE(ABORT,'equivalent publication membership is immutable'); END;
;
CREATE TRIGGER local_equivalent_workflow_update BEFORE UPDATE ON workflows
WHEN EXISTS(SELECT 1 FROM local_equivalent_workflow_sources e WHERE e.workflow_id=OLD.workflow_id)
BEGIN SELECT RAISE(ABORT,'equivalent imported publication is immutable'); END;
;
CREATE TRIGGER local_equivalent_workflow_delete BEFORE DELETE ON workflows
WHEN EXISTS(SELECT 1 FROM local_equivalent_workflow_sources e WHERE e.workflow_id=OLD.workflow_id)
BEGIN SELECT RAISE(ABORT,'equivalent imported publication is immutable'); END;
;
CREATE TRIGGER local_equivalent_version_insert BEFORE INSERT ON workflow_versions
WHEN EXISTS(SELECT 1 FROM local_equivalent_workflow_sources e WHERE e.workflow_id=NEW.workflow_id)
BEGIN SELECT RAISE(ABORT,'equivalent imported publication is immutable'); END;
;
CREATE TRIGGER local_equivalent_draft_insert BEFORE INSERT ON workflow_drafts
WHEN EXISTS(SELECT 1 FROM local_equivalent_workflow_sources e WHERE e.workflow_id=NEW.workflow_id)
BEGIN SELECT RAISE(ABORT,'equivalent imported publication is immutable'); END;
;
-- Replace the old single-publication-owner predicate, not the task ownership
-- predicate. Every run still needs the independently authenticated task source.
DROP TRIGGER local_run_publication_workspace;
;
CREATE TRIGGER local_run_publication_workspace BEFORE INSERT ON runs
WHEN EXISTS(SELECT 1 FROM local_execution_sources) AND EXISTS(SELECT 1 FROM workflows WHERE workflow_id=NEW.workflow_id)
BEGIN
  SELECT RAISE(ABORT,'local run publication workspace mismatch') WHERE NOT EXISTS(
    SELECT 1 FROM local_task_sources ts JOIN local_execution_sources es ON es.source_scope=ts.source_scope
      JOIN workflows w ON w.workflow_id=NEW.workflow_id
      WHERE ts.task_id=NEW.task_id AND (w.scope='reusable' OR (w.scope='task_local' AND w.owner_task_id=NEW.task_id))
      AND EXISTS(SELECT 1 FROM (
        SELECT workflow_id,source_scope FROM local_workflow_sources
        UNION ALL SELECT workflow_id,source_scope FROM local_equivalent_workflow_sources
      ) ws JOIN local_execution_sources wsource ON wsource.source_scope=ws.source_scope
      WHERE ws.workflow_id=w.workflow_id AND es.workspace_id=wsource.workspace_id AND es.workspace_path=wsource.workspace_path));
END;
