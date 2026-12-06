import importlib.util,json,os,subprocess,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('pair',Path(__file__).resolve().parents[1]/'update-pair.py')
pair=importlib.util.module_from_spec(spec);spec.loader.exec_module(pair)

class PairUpgrade(unittest.TestCase):
    def test_resume_after_live_manifest_moved(self):
        with tempfile.TemporaryDirectory() as root:
            home=Path(root);profile=home/'profiles/desktop';uid='a'*32
            work=home/'orchestra-pair-updates'/uid
            profile.mkdir(parents=True);saved=work/'before-install';saved.mkdir(parents=True)
            manifest={'dependencies':{},'dsh':{'profile':{'bundles':[]}}}
            pair.save_json(profile/'package.json',manifest)
            pair.clone_file(profile/'package.json',saved/'package.json')
            before=pair.metadata(profile);after=work/'after-install';after.mkdir()
            (profile/'package.json').rename(after/'package.json')
            record=dict(status='restoring',profile=str(profile),profileTouched=True,beforeMeta=before,recoveryMeta=before,
                beforeModules=None,recoveryModules=None,hadModules=False,hadOrchestra=False,otherPackages={},data={},external=[])
            pair.save_json(work/'receipt.json',record);pair.save_json(work.parent/'latest.json',{'operation':uid})
            with patch.object(pair,'closed',return_value=None):
                pair.update(SimpleNamespace(action='rollback',dsh_home=root,archive_new_ledger=False))
            self.assertEqual(pair.metadata(profile),before)
            self.assertEqual(pair.read_json(work/'receipt.json')['status'],'rolled-back')
            self.assertEqual(pair.read_json(profile/'package.json'),manifest)

    def test_other_changed_runtime_file_is_checked(self):
        with tempfile.TemporaryDirectory() as root:
            base=Path(root);repo=base/'source';pkg=repo/'packages'/'fixture';profile=base/'profile'
            (pkg/'lib').mkdir(parents=True);(profile/'node_modules').mkdir(parents=True)
            manifest={'name':'fixture','files':['lib'],'main':'lib/entry.js'}
            pair.save_json(pkg/'package.json',manifest)
            (pkg/'lib/entry.js').write_bytes(b'export const n=1\n');(pkg/'lib/other.js').write_bytes(b'export const local=1\n')
            def git(*args):subprocess.run(['git','-C',repo,*args],capture_output=True,check=True)
            git('init','-b','main');git('add','.');git('-c','user.name=test','-c','user.email=t@example.invalid','commit','-m','fixture')
            git('update-ref','refs/remotes/origin/main','HEAD')
            dest=profile/'node_modules/fixture'
            if os.name=='nt':subprocess.run(['cmd.exe','/d','/c','mklink','/j',str(dest),str(pkg)],check=True,capture_output=True)
            else:dest.symlink_to(pkg,target_is_directory=True)
            pair.save_json(profile/'package.json',{'dsh':{'profile':{'bundles':['fixture']}},'dependencies':{'fixture':'link:'+str(pkg)}})
            candidate={k:(pkg/k).read_bytes() for k in pair.package_files(pkg)}
            (pkg/'lib/other.js').write_bytes(b'export const local=2\n')
            with self.assertRaisesRegex(pair.Stop,'lib/other.js'):pair.linked_check(profile,'fixture',candidate)
            candidate['lib/other.js']=(pkg/'lib/other.js').read_bytes()
            self.assertEqual(pair.linked_check(profile,'fixture',candidate),str(pkg.resolve()))

if __name__=='__main__':unittest.main()
