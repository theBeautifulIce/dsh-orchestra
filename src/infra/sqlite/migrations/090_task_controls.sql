-- The profile owns personal filing for immutable legacy ledgers.
CREATE TABLE local_history_task_folders (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL, ledger_id TEXT NOT NULL, task_id TEXT NOT NULL, folder INTEGER NOT NULL CHECK(folder BETWEEN 0 AND 2),
  changed_at TEXT NOT NULL, operation_id TEXT NOT NULL, UNIQUE(ledger_id,task_id)
);
;
CREATE INDEX history_folders_workspace ON local_history_task_folders(workspace_id,revision);
;
-- Operator holds are independent of engine recovery, approvals and cancellation.
ALTER TABLE tasks ADD COLUMN operator_paused_at TEXT;
;
ALTER TABLE tasks ADD COLUMN deleted_at TEXT;
;
ALTER TABLE tasks ADD COLUMN control_revision INTEGER NOT NULL DEFAULT 0;
;
CREATE INDEX tasks_in_trash ON tasks(task_id) WHERE deleted_at IS NOT NULL;
;
-- Keep the existing indexed counts and pagination for all three folders.
DROP VIEW management_task_facts;
;
CREATE VIEW management_task_facts AS SELECT o.task_id,t.title,t.current_run_id,o.lane,
  CASE WHEN t.deleted_at IS NOT NULL THEN 2 ELSE o.archived END AS archived,o.sort_at,o.sort_weight,
  COALESCE(s.source_scope,'') AS source_scope FROM task_attention_order o JOIN tasks t USING(task_id)
  LEFT JOIN local_task_sources s USING(task_id);
;
CREATE TRIGGER management_task_trash AFTER UPDATE OF deleted_at ON tasks
WHEN OLD.deleted_at IS NOT NEW.deleted_at BEGIN
  INSERT INTO management_refresh_task VALUES(NEW.task_id);
END;
;
-- A one-off task can finish its final in-flight step while dispatch is held.
CREATE TRIGGER task_hold_closed_run AFTER UPDATE OF status ON runs
WHEN NEW.status IN ('succeeded','succeeded_with_unverified','failed','failed_with_unverified','orphaned','cancelled')
  AND OLD.status IS NOT NEW.status BEGIN
  UPDATE tasks SET operator_paused_at=NULL,control_revision=control_revision+1
    WHERE task_id=NEW.task_id AND current_run_id=NEW.run_id AND operator_paused_at IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM task_triggers a WHERE a.task_id=NEW.task_id);
END;
