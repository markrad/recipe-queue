#!/bin/bash
PAGE=$(tr -dc 'a-z0-9' </dev/urandom | head -c 7)
curl -X POST "http://localhost:13010/submit" \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "url": "https://www.facebook.com/share/r/fiction$PAGE"
}
EOF
  