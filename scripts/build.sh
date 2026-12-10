#!/usr/bin/env bash
set -euo pipefail

project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
dist_root="$project_root/dist"

rm -rf "$dist_root"
mkdir -p "$dist_root/server" "$dist_root/.openai"
cp "$project_root/worker/index.js" "$dist_root/server/index.js"
printf "\n" >> "$dist_root/server/index.js"
cat "$project_root/worker/hub.js" >> "$dist_root/server/index.js"
for app in attendance baskets; do
  if [[ "$app" == "attendance" ]]; then worker_name=unifiedAttendance; else worker_name=unifiedBaskets; fi
  {
    printf '\nconst %s = (() => {\n' "$worker_name"
    sed 's/^export default {/const app = {/' "$project_root/worker/unified-$app.js"
    printf '\nreturn app;\n})();\n'
  } >> "$dist_root/server/index.js"
done
cp "$project_root/.openai/hosting.json" "$dist_root/.openai/hosting.json"

echo "Built $dist_root"
