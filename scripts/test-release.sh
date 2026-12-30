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

npm run test:whisper -- "$1/whisper"
if [[ "$RUNNER_OS" == Linux ]]; then
  xvfb-run -a npm run bench:desktop:window -- "$1/whisper"
else
  npm run bench:desktop:window -- "$1/whisper"
  npm run test:llama -- "$1/llama"
fi
