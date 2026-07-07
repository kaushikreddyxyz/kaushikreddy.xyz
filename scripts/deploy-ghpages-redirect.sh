#!/usr/bin/env bash
# Replace kaushikreddyxyz.github.io with a redirect shell: every path
# forwards to the same path on kaushikreddy.xyz (the future-canonical
# apex — NOT the dev endpoint). GH Pages serves 404.html for unknown
# paths, so the JS redirect covers every deep link.
set -euo pipefail
PAGES_REPO="kaushikreddyxyz/kaushikreddyxyz.github.io"
TMP=$(mktemp -d)
cat > "$TMP/index.html" <<'HTML'
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>kaushikreddy.xyz</title>
<link rel="canonical" href="https://kaushikreddy.xyz/">
<script>location.replace("https://kaushikreddy.xyz" + location.pathname + location.search + location.hash);</script>
<meta http-equiv="refresh" content="0; url=https://kaushikreddy.xyz/">
</head>
<body><p>This site has moved to <a href="https://kaushikreddy.xyz">kaushikreddy.xyz</a>.</p></body>
</html>
HTML
cp "$TMP/index.html" "$TMP/404.html"
touch "$TMP/.nojekyll"
cd "$TMP"
git init -q -b main
git add -A
git -c user.name="deploy" -c user.email="kr.reddy.kaushik@gmail.com" commit -q -m "Redirect to kaushikreddy.xyz"
git push -f "https://github.com/$PAGES_REPO.git" main
cd - >/dev/null
rm -rf "$TMP"
echo "github.io now redirects to kaushikreddy.xyz"
