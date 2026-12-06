-- Consent belongs to the local operator, separately from model-editable role definitions.
CREATE TABLE fixed_role_auto_preferences (
  role_id TEXT PRIMARY KEY REFERENCES fixed_roles(role_id),
  consent_id TEXT NOT NULL, after_seq INTEGER NOT NULL CHECK(after_seq>=0),
  projects TEXT NOT NULL CHECK(json_valid(projects) AND json_type(projects)='array')
);
;
-- Claim before requesting the model so reconnects and restarts cannot repeat an automatic call.
CREATE TABLE fixed_role_auto_tasks (
  task_id TEXT NOT NULL REFERENCES tasks(task_id), role_id TEXT NOT NULL, role_version INTEGER NOT NULL,
  PRIMARY KEY(task_id,role_id,role_version),
  FOREIGN KEY(role_id,role_version) REFERENCES fixed_role_versions(role_id,version)
);
;
-- Previously accepted versions remain readable without a stored short report.
ALTER TABLE fixed_role_contributions ADD COLUMN delivery TEXT CHECK(delivery IS NULL OR (length(delivery)<=2048 AND json_valid(delivery)));
