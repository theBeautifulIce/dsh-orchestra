export const safePayload = "CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END"
export const subject = `COALESCE(${['target_summary','title','summary'].map(k=>`CASE WHEN json_type(${safePayload}, '$.${k}')='text' AND length(trim(json_extract(${safePayload}, '$.${k}')))>0 THEN json_extract(${safePayload}, '$.${k}') END`).join(',')})`
