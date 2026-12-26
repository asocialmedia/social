#!/usr/bin/env bash
# Emits the version metadata the image build consumes, as step outputs.
#
# Usage: app-version.sh <app-name>
# Requires: GITHUB_OUTPUT
set -euo pipefail

app="${1:?usage: app-version.sh <app-name>}"
output="${GITHUB_OUTPUT:?GITHUB_OUTPUT is required}"

case "$app" in
  classifier|recsys|scheduler)
    app_version=$(python3 -c 'import sys,tomllib; print(tomllib.load(open(sys.argv[1],"rb"))["package"]["version"])' "services/$app/Cargo.toml")
    [[ "$app_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
    ;;
  *) app_version="$(jq -er '.version | strings | select(length > 0)' "apps/$app/package.json")" ;;
esac
root_version="$(jq -r '.version' "package.json")"

{
  echo "app_version=${app_version}"
  echo "root_version=${root_version}"
  echo "tag_name=${app}-v${app_version}"
  echo "sha_short=$(git rev-parse --short HEAD)"
} >>"${output}"
