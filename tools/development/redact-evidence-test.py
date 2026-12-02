import io, json, runpy, zipfile, unittest, pathlib, subprocess, sys, tempfile
M=runpy.run_path(str(pathlib.Path(__file__).with_name('redact-evidence.py')))
def z(entries):
    b=io.BytesIO()
    with zipfile.ZipFile(b,'w') as out:
        for name,data in entries.items():out.writestr(name,data)
    return b.getvalue()
def counts():return dict(blocks=0,fields=0,entries=0,bytes=0,free_text=0,opaque_omitted=0)
class Redaction(unittest.TestCase):
    def test_nested(self):
        raw=z({'session.zip':z({'events.jsonl':json.dumps({'message':{'content':[{'type':'reasoning','text':'private sample'},{'type':'text','text':'public sample'}]},'api_key':'private-key-example'})+'\n'}),'SHA256.json':'{}','package.tgz':b'opaque'})
        c=counts();out=M['redact'](raw,c);M['audit'](out)
        self.assertEqual((c['blocks'],c['fields'],c['opaque_omitted']),(1,1,1))
        with zipfile.ZipFile(io.BytesIO(out)) as outer:
            self.assertNotIn('package.tgz',outer.namelist());self.assertNotIn('SHA256.json',outer.namelist())
            with zipfile.ZipFile(io.BytesIO(outer.read('session.zip'))) as nested:
                result=nested.read('events.jsonl');self.assertIn(b'public sample',result);self.assertNotIn(b'private',result.replace(b'private_reasoning_removed',b''))
    def test_unsafe_and_invalid(self):
        for entries in [{'../escape.json':'{}'},{'session.jsonl':'{invalid'},{M['MANIFEST']:'{}'}]:
            with self.assertRaises(ValueError):M['redact'](z(entries),counts())
    def test_structured_objects_camel_case_and_uppercase_extension(self):
        raw=z({'EVENTS.JSON':json.dumps({'reasoning':{'text':'fixture'},'source':{'replayState':{'raw':'fixture'}},'accessToken':'fixture','reasoning_effort':'low','usage':{'output_tokens':12}})})
        c=counts();out=M['redact'](raw,c);M['audit'](out)
        with zipfile.ZipFile(io.BytesIO(out)) as archive:
            item=json.loads(archive.read('EVENTS.JSON'))
            self.assertEqual(item,{'source':{},'reasoning_effort':'low','usage':{'output_tokens':12}})
        with self.assertRaises(ValueError): M['assert_review_structure']({'source':{'replayState':{'raw':'fixture'}}})
    def test_json_encoded_payload_private_fields_and_reasoning(self):
        value={'payload':json.dumps({'authorization':'fixture-secret','content':[{'type':'reasoning','text':'fixture-private'}],'tool':'read','usage':{'reasoning_tokens':7}})}
        output=M['redact'](z({'ledger.json':json.dumps(value)}),counts());M['audit'](output)
        with zipfile.ZipFile(io.BytesIO(output)) as archive:
            data=archive.read('ledger.json');self.assertNotIn(b'fixture-secret',data);self.assertNotIn(b'fixture-private',data)
            decoded=json.loads(json.loads(data)['payload']);self.assertEqual(decoded['tool'],'read');self.assertEqual(decoded['usage']['reasoning_tokens'],7)
    def test_audit_rejects_encoded_private_fields(self):
        with self.assertRaisesRegex(ValueError,'private structured field survived'):
            M['assert_review_structure']({'payload':json.dumps({'access_token':'fixture-secret'})})
    def test_deep_encoded_json_fails_closed(self):
        encoded='['*2000+'{"authorization":"deep-secret-sentinel"}'+']'*2000
        with self.assertRaisesRegex(ValueError,'embedded JSON nesting limit'):M['sanitize']({'payload':encoded},counts())
        with self.assertRaisesRegex(ValueError,'embedded JSON nesting limit'):M['assert_review_structure']({'payload':encoded})
    def test_cli_deep_json_no_partial_copy_or_traceback(self):
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory);source=root/'source.zip';target=root/'review.zip'
            encoded='['*2000+'{"authorization":"deep-secret-sentinel"}'+']'*2000
            source.write_bytes(z({'ledger.json':json.dumps({'payload':encoded})}))
            result=subprocess.run([sys.executable,'-B',str(pathlib.Path(__file__).with_name('redact-evidence.py')),str(source),str(target)],capture_output=True,text=True)
            self.assertNotEqual(result.returncode,0);self.assertFalse(target.exists());self.assertIn('BLOCKED:',result.stderr)
            self.assertNotIn('Traceback',result.stderr);self.assertNotIn('deep-secret-sentinel',result.stderr)
if __name__=='__main__':unittest.main()
