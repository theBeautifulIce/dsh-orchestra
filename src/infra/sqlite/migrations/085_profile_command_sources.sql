-- Profile receipt ownership must commit/roll back together with the command.
-- Do not infer old ownership from a shared human actor, operation UUID, or receipt body.
CREATE TABLE local_operation_sources (
  operation_id TEXT PRIMARY KEY REFERENCES inbox(operation_id),
  source_scope TEXT NOT NULL REFERENCES local_execution_sources(source_scope)
);
;
CREATE INDEX local_operation_sources_scope ON local_operation_sources(source_scope,operation_id);
;
CREATE TRIGGER local_operation_source_immutable_update BEFORE UPDATE ON local_operation_sources
BEGIN SELECT RAISE(ABORT,'operation source is immutable'); END;
;
CREATE TRIGGER local_operation_source_immutable_delete BEFORE DELETE ON local_operation_sources
BEGIN SELECT RAISE(ABORT,'operation source is immutable'); END;
