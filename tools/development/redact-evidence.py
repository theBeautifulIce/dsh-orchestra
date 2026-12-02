#!/usr/bin/env python3
"""Make a separate redacted review copy of an evidence ZIP, not a new raw receipt.
Only supported text/JSON/JSONL/ZIP evidence; never send opaque binary members.
Historical manifests are preserved as original claims, not checksums of the copy.
Structured redaction is NOT a guarantee of absence of all sensitive free text.
"""
import argparse, hashlib, io, json, pathlib, stat, zipfile

MAX_MEMBER = 64 * 1024 * 1024
MAX_TOTAL = 256 * 1024 * 1024
MAX_DEPTH = 5
MAX_ENTRIES = 5000
DROP_TYPES = {'reasoning', 'reasoning-delta', 'reasoning-chunks', 'thinking', 'thinking-delta', 'redacted-thinking', 'reasoning_delta', 'thinking_delta'}
DROP_KEYS = {'reasoning_content', 'reasoning_text', 'reasoning_chunks', 'thinking_content', 'thoughts', 'authorization', 'api_key', 'apikey', 'access_token', 'refresh_token', 'password', 'cookie', 'set-cookie', 'private_key', 'connection_token', 'gateway_token'}
MANIFEST = 'REDACTION-MANIFEST.json'
# Normalize separators and case without matching metering fields such as reasoning_effort.
def key_id(key): return ''.join(c for c in key.casefold() if c.isalnum())
PRIVATE_KEY_IDS = {key_id(k) for k in DROP_KEYS} | {'reasoning','replaystate','thinking','rawreasoning','redactedthinking','bearertoken','authtoken'}


def digest(b): return hashlib.sha256(b).hexdigest()

def sanitize(obj, counts):
    if isinstance(obj, dict):
        if isinstance(obj.get('type'), str) and obj['type'].lower() in DROP_TYPES:
            counts['blocks'] += 1
            return {'type': 'redacted-content', 'reason': 'private_reasoning_removed'}
        out = {}
        for k, v in obj.items():
            if key_id(k) in PRIVATE_KEY_IDS:
                counts['fields'] += 1
                continue
            out[k] = sanitize(v, counts)
        return out
    if isinstance(obj, list): return [sanitize(v, counts) for v in obj]
    if isinstance(obj,str) and obj.lstrip().startswith(('{','[')):
        # SQLite payload columns and diagnostic RPC errors can contain JSON encoded as a string.
        # Preserve the column type while removing the same structured private fields recursively.
        try: decoded=json.loads(obj)
        except RecursionError:raise ValueError('embedded JSON nesting limit') from None
        except ValueError:return obj
        if isinstance(decoded,(dict,list)):
            try:return json.dumps(sanitize(decoded,counts),ensure_ascii=False,separators=(',',':'),allow_nan=False)
            except RecursionError:raise ValueError('embedded JSON nesting limit') from None
    return obj

def json_bytes(obj): return (json.dumps(obj, ensure_ascii=False, separators=(',', ':'), allow_nan=False) + '\n').encode('utf-8')

def redact(raw, state, depth=0):
    if depth > MAX_DEPTH: raise ValueError('archive nesting limit')
    entries = []
    target = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(raw)) as src, zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_DEFLATED) as dst:
        names = set()
        for member in src.infolist():
            name = member.filename
            p = pathlib.PurePosixPath(name)
            if (not name or name in names or name.startswith('/') or '\\' in name or ':' in name or '..' in p.parts or
                    stat.S_ISLNK(member.external_attr >> 16) or member.flag_bits & 1 or name == MANIFEST):
                raise ValueError('unsafe or previously redacted archive member')
            names.add(name)
            if member.is_dir(): continue
            state['entries'] += 1
            state['bytes'] += member.file_size
            if state['entries'] > MAX_ENTRIES or member.file_size > MAX_MEMBER or state['bytes'] > MAX_TOTAL:
                raise ValueError('archive expansion limit')
            data = src.read(member)
            ext = p.suffix.lower()
            # Never leave a stale checksum file where it could be mistaken for
            # the integrity manifest of the review copy.
            original_claim = 'sha256' in p.name.lower() or ext == '.sha256'
            if original_claim:
                dest = name + '.original-claim.txt'
                # The manifest only records its digest; no ambiguous stale contents.
                data_out = json_bytes({'original_manifest_sha256': digest(data), 'status': 'original_claim_not_valid_for_review_copy'})
            elif ext == '.zip':
                dest = name
                data_out = redact(data, state, depth + 1)
            elif ext == '.json':
                dest = name
                data_out = json_bytes(sanitize(json.loads(data.decode('utf-8-sig')), state))
            elif ext == '.jsonl':
                dest = name
                data_out = b''.join(json_bytes(sanitize(json.loads(line), state)) for line in data.decode('utf-8-sig').splitlines() if line.strip())
            elif ext in {'.txt', '.md', '.log', '.csv'}:
                dest = name
                data.decode('utf-8-sig', errors='strict')
                data_out = data
                state['free_text'] += 1
            else:
                dest = name + '.omitted.json'
                data_out = json_bytes({'status':'opaque_member_omitted','original_sha256':digest(data),'bytes':len(data)})
                state['opaque_omitted'] += 1
            if dest in dst.namelist(): raise ValueError('redacted name collision')
            dst.writestr(dest, data_out)
            entries.append({'original_path': name, 'review_path': dest, 'original_sha256': digest(data), 'review_sha256': digest(data_out), 'changed': data != data_out or name != dest})
        dst.writestr(MANIFEST, json_bytes({'version': 1, 'kind': 'redacted_review_copy_not_raw_evidence', 'original_zip_sha256': digest(raw), 'entries': entries,
                                        'free_text_requires_human_review': True}))
    return target.getvalue()

def assert_review_structure(value):
    # Validate the output directly; do not sanitize it again and infer safety
    # from the transform's own counters.
    if isinstance(value, dict):
        if isinstance(value.get('type'), str) and value['type'].casefold() in DROP_TYPES:
            raise ValueError('private content block survived')
        for k, v in value.items():
            if key_id(k) in PRIVATE_KEY_IDS: raise ValueError('private structured field survived')
            assert_review_structure(v)
    elif isinstance(value, list):
        for v in value: assert_review_structure(v)
    elif isinstance(value,str) and value.lstrip().startswith(('{','[')):
        try: decoded=json.loads(value)
        except RecursionError:raise ValueError('embedded JSON nesting limit') from None
        except ValueError:return
        if isinstance(decoded,(dict,list)):
            try:assert_review_structure(decoded)
            except RecursionError:raise ValueError('embedded JSON nesting limit') from None

def audit(raw, depth=0):
    if depth > MAX_DEPTH: raise ValueError('archive nesting limit')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        receipt = json.loads(z.read(MANIFEST))
        if set(z.namelist()) != {MANIFEST} | {x['review_path'] for x in receipt['entries']}:
            raise ValueError('review manifest mismatch')
        for entry in receipt['entries']:
            name = entry['review_path']; data = z.read(name)
            if digest(data) != entry['review_sha256']: raise ValueError('review copy hash mismatch')
            suffix = pathlib.PurePosixPath(name).suffix.lower()
            if suffix == '.zip': audit(data, depth+1)
            elif suffix in {'.json','.jsonl'}:
                for v in ([json.loads(data)] if suffix == '.json' else [json.loads(line) for line in data.splitlines() if line.strip()]): assert_review_structure(v)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=pathlib.Path); parser.add_argument('review_copy', type=pathlib.Path)
    args = parser.parse_args()
    if args.source.resolve() == args.review_copy.resolve() or args.review_copy.exists(): raise SystemExit('Refuse overwrite; use a separate output path')
    counts = {'blocks': 0, 'fields': 0, 'entries': 0, 'bytes': 0, 'free_text': 0, 'opaque_omitted': 0}
    try:
        if args.source.stat().st_size > MAX_TOTAL: raise ValueError('input size limit')
        raw = args.source.read_bytes(); out = redact(raw, counts); audit(out)
        with args.review_copy.open('xb') as f: f.write(out)
    except (ValueError, OSError, zipfile.BadZipFile, KeyError, RecursionError) as error:
        # No raw source contents in logs.
        raise SystemExit('BLOCKED: evidence format or integrity check failed ('+type(error).__name__+')') from None
    print(json.dumps({'status': 'STRUCTURED_REDACTION_PASS_REVIEW_FREE_TEXT', **counts, 'original_sha256': digest(raw), 'review_sha256': digest(out)}))

if __name__ == '__main__': main()
