-- New chat receipts are explicitly scoped to the authenticated source, not the operator alone.
-- NULL is reserved for pre-082 receipts until a proven single-source legacy ledger is opened.
ALTER TABLE chat_task_receipts ADD COLUMN source_scope TEXT CHECK(source_scope IS NULL OR length(source_scope) BETWEEN 1 AND 256);
;
CREATE INDEX chat_task_receipts_source_scope ON chat_task_receipts(source_scope,plan_id);
;
CREATE TRIGGER chat_task_receipts_source_required BEFORE INSERT ON chat_task_receipts
WHEN NEW.source_scope IS NULL OR length(NEW.source_scope)=0
BEGIN SELECT RAISE(ABORT,'chat receipt requires a source scope'); END;
;
CREATE TRIGGER chat_task_receipts_source_immutable BEFORE UPDATE OF source_scope ON chat_task_receipts
WHEN OLD.source_scope IS NOT NULL AND NEW.source_scope IS NOT OLD.source_scope
BEGIN SELECT RAISE(ABORT,'chat receipt source scope is immutable'); END;
