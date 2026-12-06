#!/usr/bin/env python3
"""Install two verified release archives into one offline DSH Desktop profile."""
import argparse, contextlib, hashlib, json, os, re, shutil, sqlite3, stat, subprocess, sys, tarfile, tempfile, time, uuid
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit
from urllib.request import url2pathname

PLUGINS={'orchestra':'dsh-orchestra','immunity':'dsh-memory-plugin'}
META=('package.json','pnpm-lock.yaml','pnpm-workspace.yaml')
SLOTS=(*META,'node_modules')

class Stop(Exception):
    pass

def require(condition, detail):
    if not condition:
        raise Stop(detail)

def read_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

def save_json(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.orchestra-write-', mode='w', encoding='utf-8', delete=False) as handle:
        tmp=Path(handle.name)
        try:
            json.dump(value, handle, ensure_ascii=False, indent=2)
            handle.flush()
            os.fsync(handle.fileno())
        except BaseException:
            handle.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        if path.exists(): shutil.copymode(path,tmp)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)

def digest(path):
    sha = hashlib.sha256()
    with path.open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            sha.update(chunk)
    return sha.hexdigest()

def exists(path):
    return os.path.lexists(path)

def link(path):
    s = path.lstat()
    return stat.S_ISLNK(s.st_mode) or bool(getattr(s, 'st_file_attributes', 0) & 1024)

def safe_path(path):
    require('..' not in path.parts, f'请使用不含 .. 的绝对路径：{path}')
    for part in (path, *path.parents):
        require(not exists(part) or not link(part), f'路径包含链接或重解析点：{part}')
    return path

def content(path):
    if not exists(path):
        return None
    require(path.is_file() and not link(path), f'不是普通文件：{path}')
    return [digest(path), bool(path.stat().st_mode & stat.S_IXUSR) if os.name != 'nt' else False]

def tree(path, package=False):
    """Do not follow any link in a pnpm graph; retain link target strings."""
    if not exists(path):
        return None
    require(path.is_dir() and not link(path), f'需要普通目录：{path}')
    result = hashlib.sha256()
    def visit(directory):
        for p in sorted(directory.iterdir(), key=lambda p: p.name):
            if package and p.name in ('node_modules', '.git'):
                continue
            name = p.relative_to(path).as_posix()
            if link(p):
                value = ['link', os.readlink(p)]
            elif p.is_dir():
                value = ['directory']
            else:
                value = ['file', *content(p)]
            result.update(json.dumps([name, value], ensure_ascii=True).encode() + b'\n')
            if value == ['directory']:
                visit(p)
    visit(path)
    return result.hexdigest()

def capture(args, cwd=None, data=None, env=None):
    run = subprocess.run(args, cwd=cwd, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
    require(run.returncode == 0, f'{args[0]} / {args[1]} 失败：{run.stderr.decode(errors="replace")[-1700:]}')
    return run.stdout

def clone_file(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)

def plain_lf(raw):
    """Decode only UTF-8 plain text. Keep the BOM and every non-EOL byte."""
    try:
        raw.decode('utf-8')
    except UnicodeDecodeError:
        return None
    if re.search(rb'[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]', raw):
        return None
    lf = raw.replace(b'\r\n', b'\n')
    return None if b'\r' in lf else lf

def metadata(profile):
    return {n:content(profile / n) for n in META}

def direct_others(profile):
    manifest = read_json(profile / 'package.json')
    # Rehydrating the profile must preserve every unrelated direct package, even same-version local edits.
    result = {}
    for group in ('dependencies','devDependencies','optionalDependencies'):
        for name, spec in manifest.get(group, {}).items():
            if name in PLUGINS.values():
                continue
            require(re.fullmatch(r'(?:@[A-Za-z0-9_.-]+/)?[A-Za-z0-9_@-][A-Za-z0-9_.-]*', name), f'无效的包名：{name}')
            p = profile / 'node_modules' / name
            if p.exists():
                result[name] = tree(p.resolve(strict=True), package=True)
            else:
                result[name] = None
    return result

def package_files(root):
    manifest=read_json(root/'package.json')
    files=set()
    for name in ['package.json','cordis.patch.yml',*manifest.get('files',[])]:
        rel=PurePosixPath(name)
        require(not rel.is_absolute() and '..' not in rel.parts and not re.search(r'[:\\*?]',name), '安装来源声明了无法核实的运行文件')
        target=root/rel
        if not target.exists(): continue
        for p in ([target] if target.is_file() else target.rglob('*')):
            require(not link(p),f'运行文件中含有额外链接：{p}')
            if p.is_file(): files.add(p.relative_to(root).as_posix())
    return files


def external_sources(profile,work):
    result=[]
    for key,name in PLUGINS.items():
        entry=profile/'node_modules'/name
        if not entry.exists(): continue
        real=entry.resolve(strict=True)
        if real.is_relative_to((profile/'node_modules').resolve()): continue
        require(read_json(real/'package.json')['name']==name,'插件链接身份与清单不符')
        files={file:digest(real/file) for file in package_files(real)}
        backup=work/'external-before'/key
        for file,value in files.items():
            clone_file(real/file,backup/file)
            require(digest(backup/file)==value,f'备份时文件已变化：{file}')
        result.append(dict(key=key,real=str(real),files=files))
    return result


def verify_external(work,entries,final=False):
    for entry in entries:
        root=Path(entry['real'])
        for file,value in entry['files'].items():
            require(digest(work/'external-before'/entry['key']/file)==value and digest(root/file)==value,f'原链接或备份在事务中发生变化：{file}')


def external_config(manifest):
    data = json.loads(json.dumps(manifest))
    for name in PLUGINS.values():
        data.setdefault('dependencies', {}).pop(name, None)
    data['dsh']['profile']['bundles'] = [b for b in data['dsh']['profile']['bundles'] if b not in PLUGINS.values()]
    return data

def durable_reference(spec, profile, archive):
    if not isinstance(spec,str) or not spec.startswith('file:'):
        return False
    if spec.startswith('file://'):
        url=urlsplit(spec)
        target=Path(url2pathname(('//' + url.netloc if url.netloc else '') + url.path))
    else:
        target=profile/spec[5:]
    try:
        return os.path.samefile(target,archive)
    except OSError:
        return False

def work_lock(state):
    @contextlib.contextmanager
    def locked():
        state.mkdir(parents=True, exist_ok=True)
        with (state / 'transaction.lock').open('a+b') as f:
            if f.tell() == 0:
                f.write(b'0')
                f.flush()
            f.seek(0)
            try:
                if os.name == 'nt':
                    import msvcrt
                    msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as e:
                raise Stop('另一个补丁事务正在进行') from e
            yield
    return locked()

def live_pid(pid):
    if os.name == 'nt':
        import ctypes
        from ctypes import wintypes
        dll = ctypes.WinDLL('kernel32', use_last_error=True)
        dll.OpenProcess.argtypes = [wintypes.DWORD,wintypes.BOOL,wintypes.DWORD]
        dll.OpenProcess.restype = wintypes.HANDLE
        dll.WaitForSingleObject.argtypes = [wintypes.HANDLE,wintypes.DWORD]
        dll.CloseHandle.argtypes = [wintypes.HANDLE]
        handle = dll.OpenProcess(0x00100000,False,pid)
        if not handle:
            return ctypes.get_last_error() != 87
        try:
            return dll.WaitForSingleObject(handle,0) != 0
        finally:
            dll.CloseHandle(handle)
    try: os.kill(pid,0)
    except ProcessLookupError: return False
    except PermissionError: return True
    return True

@contextlib.contextmanager
def compatible_updater_lock(home):
    root = safe_path(home/'orchestra-updater')
    root.mkdir(exist_ok=True)
    lock = root/'desktop.update-lock'
    owner = lock/'owner.json'
    if lock.exists():
        previous = read_json(owner) if owner.is_file() else {}
        require(previous.get('program')=='orchestra-daily-dsh' and type(previous.get('pid')) is int
                and not live_pid(previous['pid']), f'另一个更新器可能正在运行，请先核对：{lock}')
        owner.unlink()
        lock.rmdir()
    lock.mkdir()
    try:
        save_json(owner,dict(program='orchestra-daily-dsh',pid=os.getpid()))
        yield
    finally:
        owner.unlink(missing_ok=True)
        lock.rmdir()

@contextlib.contextmanager
def profile_lock(profile):
    # DSH atomic-write's public mutual exclusion protocol is a <filename>.lock with pid + LF.
    lock = safe_path(profile/'package.json.lock')
    try:
        handle = lock.open('xb')
    except FileExistsError as error:
        record = lock.read_bytes()
        if not re.fullmatch(rb'[1-9][0-9]{0,9}\n',record) or live_pid(int(record)):
            raise Stop(f'DSH profile 有其他写入者：{lock}') from error
        claim = lock.with_name(lock.name+'.takeover-'+hashlib.sha256(record).hexdigest()[:16])
        with claim.open('xb') as f:
            f.write(str(os.getpid()).encode()+b'\n')
        try:
            require(lock.read_bytes()==record and not live_pid(int(record)), f'锁已变更：{lock}')
            lock.unlink()
            handle = lock.open('xb')
        finally:
            claim.unlink(missing_ok=True)
    with handle:
        handle.write(str(os.getpid()).encode()+b'\n')
    try:
        yield
    finally:
        lock.unlink()

def dsh_path(arg):
    path = Path(arg).expanduser().resolve()
    require(re.search(r'/resources/runtime/cli/bin/dsh(?:\.cmd)?$',path.as_posix(),re.I)
            and path.is_file(), f'选择 Desktop 自带的 resources/runtime/cli/bin/dsh.cmd：{path}')
    data = path.read_bytes()
    require(b'ELECTRON_RUN_AS_NODE' in data and b'dsh-desktop-host' in data, 'Desktop 启动器来源不匹配')
    return path

def snapshot_data(source, backup):
    if not source.exists():
        return None
    safe_path(source)
    before = tree(source)
    # A closed host is required. Never copy through storage links or follow links to unrelated files.
    for root, dirs, files in os.walk(source):
        require(all(not link(Path(root)/n) for n in dirs+files), f'数据目录含链接，不能安全创建快照：{root}')
    shutil.copytree(source, backup)
    require(tree(backup) == before == tree(source), f'数据备份期间有写入：{source}')
    return before

def maximum_migration(profile):
    migrations = profile / 'node_modules' / PLUGINS['orchestra'] / 'lib' / 'infra' / 'sqlite' / 'migrations'
    if not migrations.is_dir():
        migrations = profile / 'node_modules' / PLUGINS['orchestra'] / 'lib' / 'sqlite' / 'migrations'
    versions = [int(p.name[:3]) for p in migrations.glob('[0-9][0-9][0-9]_*.sql')]
    return max(versions) if versions else None

def ledger_advanced(entry, previous):
    if not entry: return False
    root = Path(entry['path'])
    if not root.is_dir() or tree(root) == entry['before']:
        return False
    for p in root.rglob('*.sqlite'):
        safe_path(p)
        with contextlib.closing(sqlite3.connect(p.as_uri() + '?mode=ro', uri=True)) as db:
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").fetchone():
                version = db.execute('SELECT MAX(version) FROM schema_migrations').fetchone()[0] or 0
                if previous is None or version > previous:
                    return True
    return False

def restore(work, receipt, allow_ledger=False):
    closed()
    profile = Path(receipt['profile'])
    with profile_lock(profile):
        restore_locked(work,receipt,profile,allow_ledger)

def restore_locked(work, receipt, profile, allow_ledger):
    saved = work / 'before-install'
    recovered = work / 'after-install'
    def checked():
        if receipt['status']=='installed' and receipt.get('profileTouched'):
            require(metadata(profile) == receipt['afterMeta'] and tree(profile/'node_modules') == receipt['afterModules'],
                    '安装后 profile 插件或包配置已变动。已保留当前内容，未开始回退。')
        if receipt.get('profileTouched'):
            for n in SLOTS:
                prev = saved / n
                if n == 'node_modules':
                    # Before node_modules is moved, only the live original exists.
                    p = prev if exists(prev) else profile / n
                    require(tree(p) == receipt['beforeModules'] or (not receipt['hadModules'] and not exists(prev)),
                            '回退节点依赖快照摘要不符')
                elif receipt['beforeMeta'][n] is not None:
                    require(content(prev) == receipt['beforeMeta'][n], f'回退配置快照摘要不符：{n}')
    verify_external(work,receipt.get('external',[]))
    checked()
    resuming = receipt['status'] == 'restoring'
    if receipt.get('profileTouched'):
        before = read_json(saved/'package.json')
        if (profile/'package.json').exists():
            live = host_ready(profile)
            require(external_config(before)==external_config(live), 'profile 中已有其他更新，已保留')
            for name, fingerprint in direct_others(profile).items():
                original = receipt['otherPackages'].get(name)
                require(fingerprint is None or fingerprint==original,'其他插件在事务后有变动，已保留：'+name)
        else:
            require(resuming and (recovered/'package.json').exists(), '无法确认当前 profile 配置，保留现场')
        if resuming:
            for n,value in metadata(profile).items():
                require(value in (None,receipt['beforeMeta'][n],receipt['recoveryMeta'][n]),
                        f'回退期间 profile 文件发生额外变化，已保留：{n}')
            require(tree(profile/'node_modules') in (None,receipt['beforeModules'],receipt['recoveryModules']),
                    '回退期间已安装依赖发生额外变化，已保留')
        else:
            receipt['recoveryMeta'] = metadata(profile)
            receipt['recoveryModules'] = tree(profile/'node_modules')
    ledger = receipt.get('data', {}).get('orchestra')
    if (not receipt.get('restoreLedger') and receipt.get('profileTouched') and receipt.get('hadOrchestra')
            and ledger_advanced(ledger, receipt.get('previousSchema'))):
        require(allow_ledger, '升级后账本已有旧插件不能识别的迁移。默认回退已停止。可用 rollback --archive-new-ledger 保留现状并切回更新前账本。')
        if ledger['before'] is not None:
            require(tree(work/'data-before'/'orchestra') == ledger['before'], '升级前的账本快照摘要不符')
        receipt['restoreLedger'] = True
    receipt['status'] = 'restoring'
    save_json(work / 'receipt.json', receipt)
    if receipt.get('restoreLedger'):
        ledger = receipt['data']['orchestra']
        live = Path(ledger['path'])
        archive = live.with_name(live.name + '.after-orchestra-' + work.name)
        if not exists(archive):
            live.rename(archive)
        if ledger['before'] is not None and not exists(live):
            temp = live.with_name(live.name + '.restoring-' + uuid.uuid4().hex)
            shutil.copytree(work/'data-before'/'orchestra',temp)
            require(tree(temp) == ledger['before'], '账本快照恢复核验失败')
            temp.rename(live)
        require(tree(live)==ledger['before'],'回退期间账本已有写入，已保留现状')
        receipt['preservedNewLedger'] = str(archive)
    if receipt.get('profileTouched'):
        recovered.mkdir(exist_ok=True)
        for n in SLOTS:
            live = profile / n
            dest = recovered / n
            prev = saved / n
            if n == 'node_modules':
                if not exists(prev) and receipt['hadModules']:
                    require(tree(live) == receipt['beforeModules'], '原 node_modules 快照缺失')
                    continue
                if exists(live) and not exists(dest):
                    live.rename(dest)
                if exists(prev):
                    require(not exists(live),'回退期间日用插件目录再次发生变化，已保留')
                    prev.rename(live)
            else:
                if content(live) == receipt['beforeMeta'][n]:
                    continue
                if exists(live) and not exists(dest):
                    live.rename(dest)
                require(not exists(live),f'回退期间 profile 文件再次发生变化，已保留：{live}')
                if receipt['beforeMeta'][n] is not None:
                    # A crash while copying cannot leave a half-written live manifest.
                    with tempfile.NamedTemporaryFile(dir=profile,prefix='.orchestra-restore-',delete=False) as handle:
                        staged=Path(handle.name)
                    try:
                        clone_file(prev,staged)
                        require(content(staged)==receipt['beforeMeta'][n],'恢复文件未通过摘要校验：'+n)
                        staged.replace(live)
                    finally:
                        staged.unlink(missing_ok=True)
        require(metadata(profile)==receipt['beforeMeta'] and tree(profile/'node_modules')==receipt['beforeModules'],
                '恢复后的 profile 与原始快照不符')
    verify_external(work,receipt.get('external',[]),final=True)
    receipt['status'] = 'rolled-back'
    save_json(work/'receipt.json', receipt)
    print('已恢复升级前的源码和安装状态。', work/'receipt.json')
    if receipt.get('preservedNewLedger'):
        print('升级后产生的账本完整保存在', receipt['preservedNewLedger'])

def host_ready(profile):
    require(profile.is_dir() and (profile/'package.json').is_file(), f'日用 desktop 配置尚未初始化或 DSH_HOME 不正确：{profile}')
    manifest = read_json(profile/'package.json')
    require(isinstance(manifest.get('dsh',{}).get('profile',{}).get('bundles'),list), 'profile 缺少 dsh.profile.bundles')
    return manifest

def persist_archive(source, base, key):
    sha = digest(source)
    path = base / 'packages' / sha / (PLUGINS[key]+'.tgz')
    safe_path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if not exists(path):
        tmp = path.with_suffix('.new')
        clone_file(source, tmp)
        tmp.replace(path)
    require(digest(path)==sha, f'持久安装件摘要不符：{path}')
    return path

def distinct(paths):
    pairs = list(paths)
    for i,(label,a) in enumerate(pairs):
        safe_path(a)
        for other,b in pairs[:i]:
            require(a != b and b not in a.parents and a not in b.parents, f'{label} 和 {other} 目录必须相互独立：{a} / {b}')

def closed():
    if os.name!='nt': return
    # Electron also runs the official Node CLI. Only the Desktop application
    # owns the live profile. Allow a short interval for a graceful exit.
    command="@(Get-CimInstance Win32_Process -Filter \"Name = 'DeepSeek Harness.exe'\" | Select-Object CommandLine,ProcessId) | ConvertTo-Json -Compress"
    deadline=time.monotonic()+6
    while True:
        data=capture(['powershell.exe','-NoProfile','-NonInteractive','-Command',command]).decode('utf-8',errors='replace').strip()
        rows=json.loads(data) if data else []
        if isinstance(rows,dict): rows=[rows]
        def desktop(p):
            line=(p.get('CommandLine') or '').lower()
            # Browser helpers are children of the application, CLI test agents
            # and JavaScript entry points do not own the desktop lifecycle.
            return not any(flag in line for flag in (' --type=',' --test ',' --liftoff-only ',' --expose-internals ')) and not re.search(r'\.(?:m?js|cjs|asar[/\\\\]dsh[/\\\\]cli)[\s"]',line)
        if not any(desktop(row) for row in rows): return
        require(time.monotonic()<deadline,'升级或回退前请从托盘退出 Desktop。')
        time.sleep(.3)


def archive_info(path,name,expected):
    require(re.fullmatch(r'[0-9a-f]{64}',expected) and digest(path)==expected,f'{name} 发布包的 SHA-256 不符')
    files={}
    with tarfile.open(path,'r:gz') as tar:
        for member in tar:
            parts=PurePosixPath(member.name).parts
            require(parts and parts[0]=='package' and '..' not in parts and not re.search(r'[:\\]',member.name),'不支持的包路径')
            if member.isdir(): continue
            require(member.isfile() and len(parts)>1 and member.size<=64*1024*1024,'不支持的包成员')
            rel='/'.join(parts[1:])
            require(rel not in files,'重复包成员')
            files[rel]=tar.extractfile(member).read()
    manifest=json.loads(files['package.json'])
    require(manifest['name']==name and manifest['main'].removeprefix('./') in files,'发布包入口或名称错误')
    require(manifest['dsh']['bundle']['patch'].removeprefix('./') in files,'缺少 DSH 入口')
    return files


def packed_runtime(name,manifest):
    # Editor backups stay in the linked checkout and the transaction snapshot.
    if re.search(r'\.bak(?:[-.].*)?$',PurePosixPath(name).name,re.I): return False
    roots=['package.json',*manifest.get('files',[])]
    return any(name==root or name.startswith(root.rstrip('/')+'/') for root in roots) and not name.lower().endswith(('.md','.txt.license'))


def linked_check(profile,name,candidate):
    location=profile/'node_modules'/name
    spec=host_ready(profile).get('dependencies',{}).get(name,'')
    if not location.exists():
        require(not spec.startswith('link:'),f'{name} 的源码链接已断开')
        return None
    active=location.resolve(strict=True)
    if active.is_relative_to((profile/'node_modules').resolve()) and not spec.startswith('link:'): return None
    require(read_json(active/'package.json')['name']==name,'安装位置与包名不符')
    cmd=['git','-C',str(active)]
    root=Path(capture([*cmd,'rev-parse','--show-toplevel']).decode().strip()).resolve()
    base=subprocess.run([*cmd,'merge-base','HEAD','refs/remotes/origin/main'],capture_output=True)
    require(base.returncode==0,'无法核对链接仓库的已发布基线：'+str(root))
    ref=base.stdout.decode().strip()
    prefix=active.relative_to(root).as_posix()
    prefix='' if prefix=='.' else prefix+'/'
    tracked=capture(['git','-C',root,'ls-tree','-rz','--name-only',ref,'--',prefix or '.']).decode().split('\0')
    names={p[len(prefix):] for p in tracked if p and p.startswith(prefix)}
    active_manifest=read_json(active/'package.json')
    conflicts=[]
    for file in sorted(package_files(active)|names):
        if not packed_runtime(file,active_manifest): continue
        local=(active/file).read_bytes() if (active/file).is_file() else None
        wanted=candidate.get(file)
        if local==wanted: continue
        ancestor=capture(['git','-C',root,'show',ref+':'+prefix+file]) if file in names else None
        if local==ancestor: continue
        if None not in (local,ancestor,wanted):
            current,old,new=map(plain_lf,(local,ancestor,wanted))
            if current is not None and old is not None and new is not None:
                if current==old or current==new: continue
                with tempfile.TemporaryDirectory() as temp:
                    paths=[Path(temp)/n for n in ('local','ancestor','release')]
                    for p,data in zip(paths,(current,old,new)): p.write_bytes(data)
                    merged=subprocess.run(['git','merge-file','-p',*paths],capture_output=True)
                    if merged.returncode==0 and merged.stdout==new: continue
        conflicts.append(file)
    require(not conflicts,'新包没有包含当前源码链接中的改动：'+str(active)+'  '+', '.join(conflicts[:30]))
    return str(active)


def check_install(profile,name,files):
    base=(profile/'node_modules'/name).resolve(strict=True)
    require(base.is_relative_to((profile/'node_modules').resolve()),f'{name} 安装后仍然指向外部开发目录')
    actual={p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file() and 'node_modules' not in p.relative_to(base).parts}
    require(actual==set(files),f'{name} 的已装文件清单与发布包不同')
    for file,data in files.items():
        require(not link(base/file) and digest(base/file)==hashlib.sha256(data).hexdigest(),f'已装文件与发布包不符：{name}/{file}')


def update(args):
    home=Path(args.dsh_home).expanduser().resolve()
    profile=safe_path(home/'profiles'/'desktop')
    state=safe_path(home/'orchestra-pair-updates')
    active=state/'latest.json'
    if args.action=='rollback':
        with work_lock(state),compatible_updater_lock(home):
            key=read_json(active)['operation']
            require(re.fullmatch(r'[a-f0-9]{32}',key),'无效的升级记录')
            work=safe_path(state/key);record=read_json(work/'receipt.json')
            require(record['profile']==str(profile),'回退记录归属不同')
            if record['status']!='rolled-back': restore(work,record,args.archive_new_ledger)
        return
    before=host_ready(profile)
    require(all((args.orchestra,args.memory,args.orchestra_sha256,args.memory_sha256)),'须提供两个发布包及各自的 SHA-256')
    arcs={'orchestra':Path(args.orchestra).resolve(strict=True),'immunity':Path(args.memory).resolve(strict=True)}
    hashes={'orchestra':args.orchestra_sha256,'immunity':args.memory_sha256}
    files={k:archive_info(arcs[k],n,hashes[k]) for k,n in PLUGINS.items()}
    roots={'orchestra':Path(args.orchestra_data or home/'orchestra'/'personal').resolve(),
           'immunity':Path(args.memory_data or home/'storages'/'dsh-memory-plugin').resolve()}
    distinct([('profile',profile),('事务',state),*roots.items()])
    links=[]
    for k,n in PLUGINS.items():
        source=linked_check(profile,n,files[k])
        if source: links.append(n)
        print(n,json.loads(files[k]['package.json'])['version'],'当前源码链接',source or '无')
    if args.action=='plan': return
    dsh=dsh_path(args.dsh)
    closed()
    with work_lock(state),compatible_updater_lock(home):
        if active.exists():
            last=state/read_json(active)['operation']/'receipt.json'
            require(read_json(last)['status'] in ('rolled-back','installed'),'有中断的事务，请先 rollback')
        packages={k:persist_archive(p,state,k) for k,p in arcs.items()}
        if not links and all(durable_reference(before.get('dependencies',{}).get(n),profile,packages[k]) for k,n in PLUGINS.items()):
            for k,n in PLUGINS.items(): check_install(profile,n,files[k])
            print('两个插件已是目标版本。');return
        uid=uuid.uuid4().hex;work=safe_path(state/uid);work.mkdir()
        saved=work/'before-install';saved.mkdir()
        modules=profile/'node_modules'
        with profile_lock(profile):
            require(host_ready(profile)==before,'原配置已变化，请重新预检')
            checked_links=[n for k,n in PLUGINS.items() if linked_check(profile,n,files[k])]
            require(checked_links==links,'插件源码链接已变化，请重新预检')
            for n in META:
                if (profile/n).exists(): clone_file(profile/n,saved/n)
            data={k:dict(path=str(p),before=snapshot_data(p,work/'data-before'/k)) for k,p in roots.items()}
            record=dict(profile=str(profile),status='prepared',beforeMeta=metadata(profile),beforeModules=tree(modules),
                hadModules=exists(modules),hadOrchestra='dsh-orchestra' in before.get('dependencies',{}),data=data,
                otherPackages=direct_others(profile),external=external_sources(profile,work),profileTouched=False,
                previousSchema=maximum_migration(profile),versions={k:json.loads(f['package.json'])['version'] for k,f in files.items()},sha256=hashes)
            save_json(work/'receipt.json',record);save_json(active,dict(operation=uid))
        try:
            closed()
            with profile_lock(profile):
                require(metadata(profile)==record['beforeMeta'] and tree(modules)==record['beforeModules'],'备份后安装目录已变化')
                for k,p in roots.items(): require(tree(p)==data[k]['before'],'数据备份后发生变化')
                verify_external(work,record['external'])
                record['profileTouched']=True;save_json(work/'receipt.json',record)
                if exists(modules): modules.rename(saved/'node_modules')
            with (work/'install.log').open('wb') as log:
                result=subprocess.run(['node',str(Path(__file__).with_name('pair-install.mjs')),str(dsh),*map(str,packages.values()),*links],
                    env={**os.environ,'DSH_HOME':str(home)},stdout=log,stderr=subprocess.STDOUT)
            require(result.returncode==0,'DSH 安装命令失败：'+str(work/'install.log'))
            with profile_lock(profile):
                after=host_ready(profile)
                require(external_config(before)==external_config(after) and direct_others(profile)==record['otherPackages'],'其他插件配置或内容发生变化')
                verify_external(work,record['external'])
                # pnpm remove/add can re-register a previously disabled plugin or move its bundle.
                prior_bundles=before['dsh']['profile']['bundles']
                live_bundles=after['dsh']['profile']['bundles']
                wanted=[*prior_bundles,*(n for n in live_bundles if n in PLUGINS.values() and n not in before.get('dependencies',{}) and n not in prior_bundles)]
                if live_bundles!=wanted:
                    after['dsh']['profile']['bundles']=wanted
                    save_json(profile/'package.json',after)
                    require(host_ready(profile)==after,'插件启用顺序未能保存')
                for k,n in PLUGINS.items():
                    check_install(profile,n,files[k])
                    require(durable_reference(after['dependencies'].get(n),profile,packages[k]),'安装包引用无效')
                    enabled=n not in before.get('dependencies',{}) or n in before['dsh']['profile']['bundles']
                    require((n in after['dsh']['profile']['bundles'])==enabled,'插件启用状态不符')
                record.update(status='installed',afterMeta=metadata(profile),afterModules=tree(modules))
                save_json(work/'receipt.json',record)
        except BaseException:
            restore(work,record);raise
        print('已核对两个发布包的全部文件。升级回执',work/'receipt.json')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description='更新日用 DSH 的 Orchestra 与 Immunity，保留数据和源码链接里的本地改动')
    parser.add_argument('action',choices=['plan','update','rollback'])
    for option in ('orchestra','memory','orchestra-sha256','memory-sha256','orchestra-data','memory-data'): parser.add_argument('--'+option)
    parser.add_argument('--dsh-home',default=os.environ.get('DSH_HOME') or str(Path.home()/'.dsh'))
    parser.add_argument('--dsh',default=os.environ.get('DSH_DESKTOP_COMMAND',''))
    parser.add_argument('--archive-new-ledger',action='store_true')
    try: update(parser.parse_args())
    except (Stop,OSError,ValueError) as error: sys.exit(str(error))
