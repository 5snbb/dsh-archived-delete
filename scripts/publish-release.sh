#!/usr/bin/env bash
# Create (or reuse) the GitHub release for package.json's version and upload its tarball.
# Idempotent: re-running only fills in what is missing. The token is read from the
# Windows credential store and never printed.
set -euo pipefail
cd "$(dirname "$0")/.."
# HTTPS_PROXY is honoured when the network needs it; never hardcode one here.
export HTTPS_PROXY=${HTTPS_PROXY:-}
TOKEN=$(printf 'protocol=https\nhost=github.com\n\n' | '/c/Program Files/Git/mingw64/bin/git-credential-manager.exe' get | sed -n 's/^password=//p')
[ -n "$TOKEN" ] || { echo "no github token in the credential store" >&2; exit 3; }
REPO=5snbb/dsh-archived-delete
API=https://api.github.com/repos/$REPO

json() { node -e "const j=JSON.parse(require('fs').readFileSync('$1','utf8'));console.log($2)"; }

TAG=$(node -e 'process.stdout.write("v"+JSON.parse(require("fs").readFileSync("package.json","utf8")).version)')
TARBALL=$(node -e 'process.stdout.write("dsh-archived-delete-"+JSON.parse(require("fs").readFileSync("package.json","utf8")).version+".tgz")')
[ -f "$TARBALL" ] || { echo "missing $TARBALL; run npm pack first" >&2; exit 4; }

curl -sS -m 60 -o .release-existing.json -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$API/releases/tags/$TAG" > .release-status.txt || true
STATUS=$(tr -d '\r\n' < .release-status.txt)

if [ "$STATUS" = "200" ]; then
  RELEASE_ID=$(json .release-existing.json 'j.id')
  echo "reusing release $TAG (id $RELEASE_ID)"
else
  node scripts/release-notes.mjs > .release-info.json
  node -e 'const i=JSON.parse(require("fs").readFileSync(".release-info.json","utf8"));require("fs").writeFileSync(".release-body.json",JSON.stringify({tag_name:i.tag,name:i.name,body:i.body,draft:false,prerelease:false}))'
  curl -sS -m 60 -o .release-created.json -X POST \
    -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" -H "Content-Type: application/json" \
    --data-binary @.release-body.json "$API/releases"
  RELEASE_ID=$(json .release-created.json 'j.id')
  echo "created release $TAG (id $RELEASE_ID)"
fi
[ -n "${RELEASE_ID:-}" ] || { echo "release id missing" >&2; exit 5; }

curl -sS -m 60 -o .release-assets.json -H "Authorization: Bearer $TOKEN" "$API/releases/$RELEASE_ID/assets"
if node -e "process.exit(JSON.parse(require('fs').readFileSync('.release-assets.json','utf8')).some(a=>a.name==='$TARBALL')?0:1)"; then
  echo "asset $TARBALL already uploaded"
else
  curl -sS -m 180 -o .release-asset.json -X POST \
    -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
    -H "Content-Type: application/gzip" --data-binary "@$TARBALL" \
    "https://uploads.github.com/repos/$REPO/releases/$RELEASE_ID/assets?name=$TARBALL"
  echo "uploaded $TARBALL"
fi

echo "--- release ---"
curl -sS -m 60 -H "Authorization: Bearer $TOKEN" "$API/releases/tags/$TAG" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(JSON.stringify({tag:r.tag_name,name:r.name,draft:r.draft,prerelease:r.prerelease,assets:(r.assets||[]).map(a=>({name:a.name,size:a.size,url:a.browser_download_url})),page:r.html_url},null,1))})'
