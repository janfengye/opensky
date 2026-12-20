#!/bin/bash
# Run from the release checkout on a clean hosted runner. Arguments are
# Resources directories from already verified, unpacked downloads.
set -euo pipefail
[[ "$GITHUB_REPOSITORY" == saadkamal/opensky && "$RUNNER_ENVIRONMENT" == github-hosted ]]
[[ "$GITHUB_EVENT_NAME" == release || "$GITHUB_EVENT_NAME" == workflow_dispatch ]]
[[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && $# -gt 0 ]]
node scripts/check-lockfile.js
npm ci --ignore-scripts
for resources in "$@"; do
  node scripts/verify-package.js "$resources" "$TAG"
done

# The Linux download uses an external speech server. Build the test server
# from the same pinned source used in CI. Mac and Windows ship their own.
if [[ "$RUNNER_OS" == Linux ]]; then
  npm run whisper -- --test-linux
  speech=(vendor/whisper/linux-*)
  [[ ${#speech[@]} == 1 && -d "${speech[0]}" ]]
  npm run test:whisper -- "${speech[0]}"
  xvfb-run -a npm run bench:desktop:window -- "${speech[0]}"
else
  npm run test:whisper -- "$1/whisper"
  npm run bench:desktop:window -- "$1/whisper"
  npm run test:llama -- "$1/llama"
fi
