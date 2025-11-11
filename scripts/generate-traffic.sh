#!/usr/bin/env bash
set -euo pipefail

CATALOG_URL=${CATALOG_URL:-http://localhost:3000/api/v1/catalog}
COUNT=${COUNT:-50}

skus=(SKU-ALPHA SKU-BETA SKU-GAMMA SKU-DELTA RACK-019 TOTE-772 LSH-900)

echo "Hitting $CATALOG_URL for $COUNT requests"

for ((i=1; i<=COUNT; i++)); do
  sku="${skus[$RANDOM % ${#skus[@]}]}"
  curl -s "$CATALOG_URL/$sku" > /dev/null || true
  sleep 0.2
  if (( i % 10 == 0 )); then
    echo "Sent $i requests"
  fi
 done

echo "Done"
