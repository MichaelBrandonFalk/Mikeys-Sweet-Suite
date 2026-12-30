"""Publish a tested native ARM ZIP with successful same-tag CI platform artifacts.

For recovery when the hosted ARM runner is unavailable. The operator first
builds and smoke-tests ARM on a native Mac, then stages that exact ZIP in a
draft release. Existing public releases and assets are never replaced.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile
import zipfile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def gh(*args):
    return subprocess.check_output(['gh', *args], text=True)


def api(path):
    return json.loads(gh('api', path))


def main():
    repo = os.environ['GITHUB_REPOSITORY']
    version, run_id, arm_sha = (os.environ[key] for key in ('RELEASE_VERSION', 'BUILD_RUN', 'ARM_SHA256'))
    require(re.fullmatch(r'\d+\.\d+\.\d+', version) and run_id.isdigit() and re.fullmatch('[a-f0-9]{64}', arm_sha),
            'Invalid version, build run or ARM checksum')
    tag = 'desktop-v' + version
    run = api(f'repos/{repo}/actions/runs/{run_id}')
    commit = api(f'repos/{repo}/commits/{tag}')['sha']
    require(run['head_sha'] == commit and run['head_branch'] == tag and run['event'] == 'push',
            'CI artifacts must come from the exact release tag commit')
    require(run['status'] == 'completed', 'Stop the queued build before publication to prevent duplicate releases')
    package = api(f'repos/{repo}/contents/desktop/package.json?ref={tag}')
    require(json.loads(base64.b64decode(package['content']))['version'] == version, 'Tag/package version mismatch')
    jobs = api(f'repos/{repo}/actions/runs/{run_id}/jobs?per_page=100')['jobs']
    for target in ('mac-x64', 'windows-x64', 'linux-x64'):
        require(any(target in job['name'] and job['conclusion'] == 'success' for job in jobs),
                f'Native CI build/smoke test did not pass for {target}')
    release = json.loads(gh('release', 'view', tag, '--repo', repo, '--json', 'isDraft,assets'))
    arm_name = f'Mikeys-Sweet-Suite-{version}-arm64.zip'
    require(release['isDraft'] and [a['name'] for a in release['assets']] == [arm_name],
            'Expected a draft containing only the already-tested ARM ZIP; no assets may be replaced')
    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary)
        for target in ('mac-x64', 'windows-x64', 'linux-x64'):
            gh('run', 'download', run_id, '--repo', repo, '--name', target, '--dir', str(root))
        gh('release', 'download', tag, '--repo', repo, '--pattern', arm_name, '--dir', str(root))
        require(hashlib.sha256((root / arm_name).read_bytes()).hexdigest() == arm_sha,
                'Draft ARM ZIP differs from the natively tested package')
        names = [f'Mikeys-Sweet-Suite-{version}-{suffix}' for suffix in
                 ('arm64.zip', 'x64.zip', 'x64.exe', 'amd64.deb')]
        require(sorted(p.name for p in root.iterdir()) == sorted(names), 'Unexpected or missing package files')
        for name in names[:2]:
            with zipfile.ZipFile(root / name) as archive:
                info = plistlib.loads(archive.read("Mikey's Sweet Suite.app/Contents/Info.plist"))
                require(info['CFBundleShortVersionString'] == version and
                        info['CFBundleIdentifier'] == 'com.michaelbrandonfalk.sweetsuite', 'Mac package identity mismatch')
        require(subprocess.check_output(['dpkg-deb', '-f', str(root / names[3]), 'Version'], text=True).strip() == version,
                'Linux package version mismatch')
        require((root / names[2]).read_bytes()[:2] == b'MZ', 'Windows installer is invalid')
        sums = root / 'SHA256SUMS.txt'
        sums.write_text(''.join(hashlib.sha256((root / name).read_bytes()).hexdigest() + '  ' + name + '\n' for name in names))
        # Upload only new files. No --clobber, no replacement of public assets.
        gh('release', 'upload', tag, '--repo', repo, *[str(root / name) for name in names[1:]], str(sums))
        gh('release', 'edit', tag, '--repo', repo, '--draft=false', '--prerelease', '--latest=false')
        print(f'Published {tag}: native ARM package plus same-tag CI-tested Intel, Windows and Linux packages.')


if __name__ == '__main__':
    main()
