#!/usr/bin/env bash
# Deploy the built site to kaushikreddyxyz.github.io (interim hosting).
# Builds locally (so the gitignored licensed fonts in public/fonts are
# included in dist), then force-pushes dist/ as the pages repo's main
# branch. Final hosting will be Cloudflare Pages on kaushikreddy.xyz.
set -euo pipefail
cd "$(dirname "$0")/.."

SITE_URL="${SITE:-https://kaushikreddyxyz.github.io}"
PAGES_REPO="kaushikreddyxyz/kaushikreddyxyz.github.io"

echo "Building with SITE=$SITE_URL"
SITE="$SITE_URL" npm run build

# Pages runs Jekyll by default, which drops _astro/ — disable it.
touch dist/.nojekyll

# The @astrojs/cloudflare adapter emits a worker bundle alongside the
# prerendered HTML; GitHub Pages can't run it and shouldn't host it.
rm -rf dist/_worker.js dist/_routes.json

# Ensure the pages repo exists (idempotent).
gh repo view "$PAGES_REPO" >/dev/null 2>&1 || gh repo create "$PAGES_REPO" --public -d "Personal site (built artifact; source: KaushikReddy.xyz)"

TMP=$(mktemp -d)
cp -R dist/. "$TMP"/
cd "$TMP"
git init -q -b main
git add -A
git -c user.name="deploy" -c user.email="kr.reddy.kaushik@gmail.com" commit -q -m "Deploy $(date -u +%Y-%m-%dT%H:%MZ)"
git push -f "https://github.com/$PAGES_REPO.git" main
cd - >/dev/null
rm -rf "$TMP"
echo "Pushed. Enable Pages (branch: main, root) if first deploy:"
echo "  gh api -X POST repos/$PAGES_REPO/pages -f 'source[branch]=main' -f 'source[path]=/' || true"
