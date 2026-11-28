#!/bin/bash
# Get the id of the last element that is pending
if ID=$(curl http://rr-frigate.lan:13010/queue | jq -r '.entries | map(select(.status == "pending")) | last | .id');
then
  curl -X POST "http://localhost:13010/queue/$ID/complete" \
    -H "Content-Type: application/json" \
    -d '{"status":"failed","error":"Import failed"}'
else
  echo "No pending entries to test. Add a new one"
fi