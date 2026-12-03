-- Portable substring index. Token postings contain integer document IDs, never
-- task payloads. Non-ASCII case mappings, NUL and very long text use the exact
-- Unicode matcher; no ICU/FTS extension is required of an older Desktop.
CREATE TABLE management_search_documents (
  doc INTEGER PRIMARY KEY, task_id TEXT UNIQUE NOT NULL, title_key TEXT NOT NULL, id_key TEXT NOT NULL, needs_fold INTEGER NOT NULL
);
;
CREATE INDEX management_search_extended ON management_search_documents(doc) WHERE needs_fold=1;
;
CREATE TABLE management_search_extended_sources (
  source_scope TEXT NOT NULL, doc INTEGER NOT NULL UNIQUE, PRIMARY KEY(source_scope,doc)
) WITHOUT ROWID;
;
CREATE TRIGGER management_search_extended_add AFTER INSERT ON management_search_documents WHEN NEW.needs_fold=1 BEGIN
  INSERT INTO management_search_extended_sources SELECT source_scope,NEW.doc FROM local_task_sources WHERE task_id=NEW.task_id;
END;
;
CREATE TABLE management_search_grams (
  gram TEXT NOT NULL,doc INTEGER NOT NULL,PRIMARY KEY(gram,doc)
) WITHOUT ROWID;
;
CREATE VIEW management_search_input AS SELECT task_id,lower(title) AS title_key,lower(task_id) AS id_key,
  (length(title)>512 OR length(task_id)>256 OR instr(title,char(0))>0 OR instr(task_id,char(0))>0
   OR title GLOB '*[^ -~一-鿿🀀-🫿，。！？【】（）《》：；“”‘’·—…、]*' OR task_id GLOB '*[^ -~一-鿿]*') AS needs_fold FROM tasks;
;
CREATE TRIGGER management_search_postings_add AFTER INSERT ON management_search_documents WHEN NEW.needs_fold=0 BEGIN
  INSERT INTO management_search_grams(gram,doc)
    SELECT gram,NEW.doc FROM (
      WITH RECURSIVE position(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM position WHERE n<max(length(NEW.title_key),length(NEW.id_key)))
      SELECT substr(NEW.title_key,n,3) AS gram FROM position WHERE n<=length(NEW.title_key)
      UNION SELECT substr(NEW.id_key,n,3) FROM position WHERE n<=length(NEW.id_key)
    );
END;
;
CREATE TRIGGER management_search_postings_remove AFTER DELETE ON management_search_documents BEGIN
  DELETE FROM management_search_extended_sources WHERE doc=OLD.doc;
  DELETE FROM management_search_grams WHERE doc=OLD.doc AND gram IN (
    WITH RECURSIVE position(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM position WHERE n<max(length(OLD.title_key),length(OLD.id_key)) AND OLD.needs_fold=0)
    SELECT substr(OLD.title_key,n,3) FROM position WHERE n<=length(OLD.title_key)
    UNION SELECT substr(OLD.id_key,n,3) FROM position WHERE n<=length(OLD.id_key)
  );
END;
;
INSERT INTO management_search_documents(task_id,title_key,id_key,needs_fold) SELECT * FROM management_search_input;
;
CREATE TRIGGER management_search_add AFTER INSERT ON tasks BEGIN
  INSERT INTO management_search_documents(task_id,title_key,id_key,needs_fold) SELECT * FROM management_search_input WHERE task_id=NEW.task_id;
END;
;
CREATE TRIGGER management_search_update AFTER UPDATE OF task_id,title ON tasks
WHEN (OLD.task_id,OLD.title) IS NOT (NEW.task_id,NEW.title) BEGIN
  DELETE FROM management_search_documents WHERE task_id=OLD.task_id;
  INSERT INTO management_search_documents(task_id,title_key,id_key,needs_fold) SELECT * FROM management_search_input WHERE task_id=NEW.task_id;
END;
;
CREATE TRIGGER management_search_delete AFTER DELETE ON tasks BEGIN
  DELETE FROM management_search_documents WHERE task_id=OLD.task_id;
END;
;
-- The global list is a read model. Update its rows in the originating write
-- transaction; a new member or a changed ordering key gets a fresh revision.
CREATE VIEW management_task_facts AS SELECT o.task_id,t.title,t.current_run_id,o.lane,o.archived,o.sort_at,o.sort_weight,
  COALESCE(s.source_scope,'') AS source_scope FROM task_attention_order o JOIN tasks t USING(task_id)
  LEFT JOIN local_task_sources s USING(task_id);
;
CREATE TABLE management_task_versions (
  revision INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
  current_run_id TEXT, lane TEXT NOT NULL, archived INTEGER NOT NULL, sort_at TEXT NOT NULL, sort_weight INTEGER NOT NULL, source_scope TEXT NOT NULL
);
;
CREATE INDEX management_task_page ON management_task_versions(archived,lane,sort_weight DESC,sort_at DESC,task_id);
;
CREATE INDEX management_source_task_page ON management_task_versions(source_scope,archived,lane,sort_weight DESC,sort_at DESC,task_id);
;
CREATE TABLE management_task_totals (
  source_scope TEXT NOT NULL, archived INTEGER NOT NULL, lane TEXT NOT NULL, n INTEGER NOT NULL, revision INTEGER NOT NULL,
  PRIMARY KEY(source_scope,archived,lane)
) WITHOUT ROWID;
;
CREATE TRIGGER management_task_totals_add AFTER INSERT ON management_task_versions BEGIN
  INSERT INTO management_task_totals VALUES(NEW.source_scope,NEW.archived,NEW.lane,1,NEW.revision)
    ON CONFLICT(source_scope,archived,lane) DO UPDATE SET n=n+1,revision=NEW.revision;
END;
;
CREATE TRIGGER management_task_totals_remove AFTER DELETE ON management_task_versions BEGIN
  UPDATE management_task_totals SET n=n-1 WHERE source_scope=OLD.source_scope AND archived=OLD.archived AND lane=OLD.lane;
  DELETE FROM management_task_totals WHERE source_scope=OLD.source_scope AND archived=OLD.archived AND lane=OLD.lane AND n=0;
END;
;
INSERT INTO management_task_versions(task_id,title,current_run_id,lane,archived,sort_at,sort_weight,source_scope)
  SELECT * FROM management_task_facts;
;
CREATE VIEW management_refresh_task AS SELECT task_id FROM tasks WHERE 0;
;
CREATE TRIGGER management_refresh_task_write INSTEAD OF INSERT ON management_refresh_task BEGIN
  DELETE FROM management_task_versions WHERE task_id=NEW.task_id AND NOT EXISTS(
    SELECT 1 FROM management_task_facts f WHERE f.task_id=NEW.task_id AND
      (f.title,f.current_run_id,f.lane,f.archived,f.sort_at,f.sort_weight,f.source_scope) IS
      (management_task_versions.title,management_task_versions.current_run_id,management_task_versions.lane,management_task_versions.archived,
       management_task_versions.sort_at,management_task_versions.sort_weight,management_task_versions.source_scope));
  INSERT INTO management_task_versions(task_id,title,current_run_id,lane,archived,sort_at,sort_weight,source_scope)
    SELECT * FROM management_task_facts WHERE task_id=NEW.task_id AND NOT EXISTS(SELECT 1 FROM management_task_versions WHERE task_id=NEW.task_id);
END;
;
CREATE TRIGGER management_task_insert AFTER INSERT ON task_attention_order BEGIN
  INSERT INTO management_refresh_task VALUES(NEW.task_id);
END;
;
CREATE TRIGGER management_task_update AFTER UPDATE ON task_attention_order
WHEN (OLD.lane,OLD.sort_at,OLD.sort_weight,OLD.archived) IS NOT (NEW.lane,NEW.sort_at,NEW.sort_weight,NEW.archived) BEGIN
  INSERT INTO management_refresh_task VALUES(NEW.task_id);
END;
;
CREATE TRIGGER management_task_delete AFTER DELETE ON task_attention_order BEGIN
  DELETE FROM management_task_versions WHERE task_id=OLD.task_id;
END;
;
CREATE TRIGGER management_task_title AFTER UPDATE OF title,current_run_id ON tasks
WHEN (OLD.title,OLD.current_run_id) IS NOT (NEW.title,NEW.current_run_id) BEGIN
  INSERT INTO management_refresh_task VALUES(NEW.task_id);
END;
;
-- Record exactly the public approval fields. Private payload edits, host stop
-- evidence and unrelated events must not invalidate an unchanged inbox cursor.
CREATE VIEW management_decision_facts AS
  SELECT d.decision_id, d.run_id, r.task_id, t.title, d.kind, d.status, d.created_at,
    COALESCE(CASE WHEN json_type(CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END,'$.target_summary')='text' AND length(trim(json_extract(CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END,'$.target_summary')))>0 THEN json_extract(CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END,'$.target_summary') END,
      CASE WHEN json_type(CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END,'$.title')='text' AND length(trim(json_extract(CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END,'$.title')))>0 THEN json_extract(CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END,'$.title') END,
      CASE WHEN json_type(CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END,'$.summary')='text' AND length(trim(json_extract(CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END,'$.summary')))>0 THEN json_extract(CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END,'$.summary') END) AS subject,
    CASE WHEN d.kind='pre_execution' AND d.approver='human' AND json_extract(CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END,'$.node_type')='approval'
      AND EXISTS (SELECT 1 FROM node_runs n WHERE n.node_run_id=d.node_run_id AND n.run_id=d.run_id AND n.node_type='approval')
      THEN 1 ELSE 0 END AS workflow_approval, d.expires_at, d.confirm_required, d.priority
  FROM human_decision_inbox h JOIN decisions d USING(decision_id)
  JOIN runs r ON r.run_id=d.run_id JOIN tasks t ON t.task_id=r.task_id;
;
CREATE VIEW management_decision_snapshot AS
  SELECT decision_id,task_id,COALESCE((SELECT source_scope FROM local_task_sources s WHERE s.task_id=f.task_id),'') AS source_scope,
    created_at,CASE priority WHEN 'critical' THEN 50 WHEN 'urgent' THEN 40 WHEN 'high' THEN 30 WHEN 'normal' THEN 20 WHEN 'low' THEN 10 ELSE 0 END AS priority_rank,
    json_array(run_id,task_id,title,kind,status,created_at,substr(subject,1,500),
    COALESCE(length(subject)>500,0),workflow_approval,expires_at,confirm_required,priority) AS body
  FROM management_decision_facts f;
;
CREATE TABLE management_decision_versions (
  revision INTEGER PRIMARY KEY AUTOINCREMENT, decision_id TEXT NOT NULL UNIQUE, task_id TEXT NOT NULL, source_scope TEXT NOT NULL,
  created_at TEXT NOT NULL,priority_rank INTEGER NOT NULL,body TEXT NOT NULL
);
;
CREATE INDEX management_decision_page ON management_decision_versions(priority_rank DESC,created_at,decision_id);
;
CREATE INDEX management_source_decision_page ON management_decision_versions(source_scope,priority_rank DESC,created_at,decision_id);
;
CREATE INDEX management_decision_task ON management_decision_versions(task_id);
;
CREATE TABLE management_decision_totals (source_scope TEXT NOT NULL PRIMARY KEY,n INTEGER NOT NULL,revision INTEGER NOT NULL) WITHOUT ROWID;
;
CREATE TRIGGER management_decision_totals_add AFTER INSERT ON management_decision_versions BEGIN
  INSERT INTO management_decision_totals VALUES(NEW.source_scope,1,NEW.revision)
    ON CONFLICT(source_scope) DO UPDATE SET n=n+1,revision=NEW.revision;
END;
;
CREATE TRIGGER management_decision_totals_remove AFTER DELETE ON management_decision_versions BEGIN
  UPDATE management_decision_totals SET n=n-1 WHERE source_scope=OLD.source_scope;
  DELETE FROM management_decision_totals WHERE source_scope=OLD.source_scope AND n=0;
END;
;
INSERT INTO management_decision_versions(decision_id,task_id,source_scope,created_at,priority_rank,body) SELECT * FROM management_decision_snapshot;
;
CREATE VIEW management_refresh_decision AS SELECT decision_id FROM decisions WHERE 0;
;
CREATE TRIGGER management_refresh_decision_write INSTEAD OF INSERT ON management_refresh_decision BEGIN
  DELETE FROM management_decision_versions WHERE decision_id=NEW.decision_id AND NOT EXISTS
    (SELECT 1 FROM management_decision_snapshot s WHERE s.decision_id=NEW.decision_id AND s.body=management_decision_versions.body AND s.source_scope=management_decision_versions.source_scope);
  INSERT INTO management_decision_versions(decision_id,task_id,source_scope,created_at,priority_rank,body)
    SELECT * FROM management_decision_snapshot WHERE decision_id=NEW.decision_id
    AND NOT EXISTS (SELECT 1 FROM management_decision_versions WHERE decision_id=NEW.decision_id);
END;
;
CREATE TRIGGER management_decision_insert AFTER INSERT ON decisions BEGIN
  INSERT INTO management_refresh_decision VALUES(NEW.decision_id);
END;
;
CREATE TRIGGER management_decision_update AFTER UPDATE OF decision_id,run_id,node_run_id,approver,human_attention,kind,status,created_at,payload_json,expires_at,confirm_required,priority ON decisions BEGIN
  DELETE FROM management_decision_versions WHERE decision_id=OLD.decision_id AND OLD.decision_id<>NEW.decision_id;
  INSERT INTO management_refresh_decision VALUES(NEW.decision_id);
END;
;
CREATE TRIGGER management_decision_delete AFTER DELETE ON decisions BEGIN
  DELETE FROM management_decision_versions WHERE decision_id=OLD.decision_id;
END;
;
CREATE TRIGGER management_decision_title AFTER UPDATE OF title ON tasks WHEN OLD.title IS NOT NEW.title BEGIN
  INSERT INTO management_refresh_decision SELECT d.decision_id FROM runs r JOIN human_decision_inbox d USING(run_id) WHERE r.task_id=NEW.task_id;
END;
;
CREATE TRIGGER management_decision_run AFTER UPDATE OF task_id ON runs WHEN OLD.task_id IS NOT NEW.task_id BEGIN
  INSERT INTO management_refresh_decision SELECT decision_id FROM human_decision_inbox WHERE run_id=NEW.run_id;
END;
;
CREATE TRIGGER management_decision_node AFTER UPDATE OF node_type,run_id ON node_runs
WHEN (OLD.node_type,OLD.run_id) IS NOT (NEW.node_type,NEW.run_id) BEGIN
  INSERT INTO management_refresh_decision SELECT decision_id FROM decisions WHERE node_run_id=NEW.node_run_id;
END;
;
-- Latest-first reads across tasks, and a source-leading index for a sparse
-- source in a shared profile. The underlying task binding is also checked on read.
CREATE INDEX memory_batches_global_page ON memory_batches(created_at DESC,batch_id DESC);
;
-- Every column for the collapsed panel is in this index. Reading a preview
-- never needs the table's overflow pages holding the full item content.
CREATE INDEX memory_items_panel_preview ON memory_items(
  batch_id,client_key,layer,title,CAST(substr(CAST(content AS BLOB),1,320) AS TEXT),status,verdict,judge_reason
);
;
CREATE TABLE local_memory_batch_order (
  batch_id TEXT PRIMARY KEY NOT NULL,
  source_scope TEXT NOT NULL,
  created_at TEXT NOT NULL
) WITHOUT ROWID;
;
CREATE INDEX local_memory_batch_page ON local_memory_batch_order(source_scope,created_at DESC,batch_id DESC);
;
INSERT INTO local_memory_batch_order SELECT b.batch_id,s.source_scope,b.created_at
  FROM memory_batches b JOIN local_task_sources s USING(task_id);
;
CREATE TRIGGER local_memory_order_insert AFTER INSERT ON memory_batches BEGIN
  INSERT INTO local_memory_batch_order SELECT NEW.batch_id,s.source_scope,NEW.created_at
    FROM local_task_sources s WHERE s.task_id=NEW.task_id;
END;
;
CREATE TRIGGER local_memory_order_update AFTER UPDATE OF batch_id,task_id,created_at ON memory_batches
WHEN (OLD.batch_id,OLD.task_id,OLD.created_at) IS NOT (NEW.batch_id,NEW.task_id,NEW.created_at) BEGIN
  DELETE FROM local_memory_batch_order WHERE batch_id=OLD.batch_id;
  INSERT INTO local_memory_batch_order SELECT NEW.batch_id,s.source_scope,NEW.created_at
    FROM local_task_sources s WHERE s.task_id=NEW.task_id;
END;
;
CREATE TRIGGER local_memory_order_delete AFTER DELETE ON memory_batches BEGIN
  DELETE FROM local_memory_batch_order WHERE batch_id=OLD.batch_id;
END;
;
CREATE TRIGGER local_memory_order_bind AFTER INSERT ON local_task_sources BEGIN
  INSERT INTO management_search_extended_sources SELECT NEW.source_scope,doc FROM management_search_documents WHERE task_id=NEW.task_id AND needs_fold=1
    AND NOT EXISTS(SELECT 1 FROM management_search_extended_sources e WHERE e.doc=management_search_documents.doc);
  INSERT INTO management_refresh_task VALUES(NEW.task_id);
  INSERT INTO management_refresh_decision SELECT d.decision_id FROM runs r JOIN human_decision_inbox d USING(run_id) WHERE r.task_id=NEW.task_id;
  INSERT INTO local_memory_batch_order SELECT b.batch_id,NEW.source_scope,b.created_at
    FROM memory_batches b WHERE b.task_id=NEW.task_id;
END;
;
