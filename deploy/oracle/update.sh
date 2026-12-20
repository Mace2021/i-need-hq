#!/usr/bin/env bash
# Update now instead of waiting for the once-a-minute check (also retries a version that failed before).
#   sudo bash /opt/i-need-hq/deploy/oracle/update.sh
exec /usr/local/bin/ihq-autodeploy --retry
