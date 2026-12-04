-- Latest-first operator pages read metadata before hydrated files and reports.
CREATE INDEX operator_artifacts_page ON artifacts(created_at DESC,artifact_id);
;
CREATE INDEX operator_deliveries_page ON run_acceptance_results(evaluated_at DESC,result_id);
;
CREATE INDEX operator_human_page ON decisions(approver,created_at DESC,decision_id);
;
CREATE INDEX operator_resolution_actor ON events(decision_id,run_id,seq DESC) WHERE type='decision.resolved';
;
CREATE INDEX operator_reviews_page ON node_run_events(created_at DESC,CAST(id AS TEXT),node_run_id) WHERE type='approval.native_review';
;
CREATE INDEX operator_tools_page ON node_run_events(created_at DESC,CAST(id AS TEXT),node_run_id) WHERE type='executor.tool_scope';
;
