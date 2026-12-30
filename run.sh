#!/bin/zsh
# Local demo only. Usage: ./run.sh import | services | n8n
cd "${0:A:h}"
export N8N_USER_FOLDER="$PWD/.data" N8N_LISTEN_ADDRESS=127.0.0.1 N8N_PORT=5678 N8N_SECURE_COOKIE=false
export N8N_DIAGNOSTICS_ENABLED=false N8N_VERSION_NOTIFICATIONS_ENABLED=false N8N_TEMPLATES_ENABLED=false N8N_PERSONALIZATION_ENABLED=false
export GENERIC_TIMEZONE=Asia/Kolkata N8N_RUNNERS_ENABLED=true
case "$1" in
  import)   # run while n8n is stopped
    node build-workflows.mjs && node_modules/.bin/n8n import:workflow --separate --input=workflows &&
    for id in demoErrors000007 demoFollowUp0004 demoApprove00003 demoQualify00002 demoIntake000001 demoBooking00005 demoReport000006; do
      node_modules/.bin/n8n publish:workflow --id=$id
    done ;;
  services) exec node services.mjs ;;
  n8n)      exec node_modules/.bin/n8n start ;;
  *) echo "usage: ./run.sh import | services | n8n"; exit 1 ;;
esac
