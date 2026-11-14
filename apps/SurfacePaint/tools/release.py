"""Packages a SurfacePaint release (run by .github/workflows/release.yml; works locally too).

  python3 tools/release.py --build 12 --repo owner/name [--prev <sha>] --out out

Writes out/SurfacePaint.zip (a full install), out/SurfacePaint-update.zip (the app files Update.bat replaces: no
Presets library, no sample projects, no Custom Imports), out/manifest.json and out/notes.md. Both zips carry
app/dist/version.json (build, commit, release repository), which the app reads to know what it is.
"""
import argparse, datetime, json, os, subprocess, zipfile

# shipped: everything tracked except the source and the developer files
SKIP_PREFIX = ('app/src/', 'app/node_modules/', 'desktop/', 'tools/', '.github/')
SKIP_FILE = {'CLAUDE.md', 'app/package.json', 'app/package-lock.json', 'app/tsconfig.json', 'app/build.mjs', '.gitignore', '.gitattributes'}
# a full install only: never replaced by an update (user content, or too big to send with every update)
FULL_ONLY = ('Library/Presets/', 'Library/Custom Imports/', 'Projects/')


def git(*a):
    return subprocess.run(['git', *a], check=True, capture_output=True, text=True).stdout


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--build', required=True, type=int)
    ap.add_argument('--repo', required=True)
    ap.add_argument('--prev', default='')
    ap.add_argument('--out', default='out')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    sha = git('rev-parse', 'HEAD').strip()
    files = []
    for line in git('ls-files', '-s', '-z').split('\0'):
        if not line:
            continue
        meta, path = line.split('\t', 1)
        if path.startswith(SKIP_PREFIX) or path in SKIP_FILE or not os.path.isfile(path):
            continue
        files.append((path, meta.split()[1]))
    presets = git('rev-parse', 'HEAD:Library/Presets').strip() if any(p.startswith('Library/Presets/') for p, _ in files) else ''
    date = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d %H:%M UTC')

    # what changed since the last release (commit subjects), for the notes and the app's "What's new"
    subjects = []
    if a.prev:
        try:
            subjects = [s for s in git('log', '--format=%s', f'{a.prev}..{sha}').splitlines() if s.strip()]
        except subprocess.CalledProcessError:
            subjects = []
    if not subjects:
        subjects = [git('log', '-1', '--format=%s').strip()]
    notes = '\n'.join(f'- {s}' for s in subjects[:40])

    version = {'build': a.build, 'sha': sha, 'date': date, 'repo': a.repo}
    upd = [(p, b) for p, b in files if not p.startswith(FULL_ONLY)]
    manifest = {**version, 'presets': presets, 'files': {p: b for p, b in upd}, 'notes': subjects[:40]}
    vjson = json.dumps(version, indent=1).encode()
    for name, lst in (('SurfacePaint.zip', files), ('SurfacePaint-update.zip', upd)):
        with zipfile.ZipFile(os.path.join(a.out, name), 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
            for p, _ in lst:
                if p == 'app/dist/version.json':
                    continue
                z.write(p, 'SurfacePaint/' + p)
            z.writestr('SurfacePaint/app/dist/version.json', vjson)
            z.writestr('SurfacePaint/app/dist/manifest.json', json.dumps(manifest).encode())
    with open(os.path.join(a.out, 'manifest.json'), 'w') as f:
        json.dump(manifest, f)
    with open(os.path.join(a.out, 'notes.md'), 'w') as f:
        f.write(f"**What's new**\n\n{notes}\n\n"
                "**New here?** Download **SurfacePaint.zip** below, unzip it anywhere and double-click **SurfacePaint.exe**.\n\n"
                "**Already have it?** SurfacePaint tells you when an update is out: close it and double-click "
                "**Update.bat** in its folder. Your projects, exports, settings and Custom Imports are kept.\n")
    print(f'build {a.build}: {len(files)} files ({len(upd)} in the update)')


if __name__ == '__main__':
    main()
