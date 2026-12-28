#!/usr/bin/env bash
# Sets the version of the next release in package.json and prints it.
# This is the version in package.json, or one patch higher than the last release if that is newer.
set -euo pipefail

current=$(node -p "require('./package.json').version")
released=$(git tag --list 'v[0-9]*' --sort=-version:refname | head -n 1)
released=${released#v}

if [[ -n $released && $(printf '%s\n' "$current" "$released" | sort -V | tail -n 1) == "$released" ]]; then
  npm version "$released" --no-git-tag-version --allow-same-version > /dev/null
  npm version patch --no-git-tag-version > /dev/null
fi
node -p "require('./package.json').version"
