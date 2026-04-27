#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="$SCRIPT_DIR/.env.local"

usage() {
  cat <<'EOF'
Usage:
  infra/azure/deploy.sh [--env path/to/.env]

Creates/updates:
  1. Microsoft Entra app registration
  2. Client secret for that app registration
  3. Azure Bot, Teams channel, OAuth connection
  4. teams/generated/manifest.json

Required env values are documented in infra/azure/.env.example.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env)
      ENV_FILE="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Env file not found: $ENV_FILE" >&2
  echo "Create one from infra/azure/.env.example first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

require_var() {
  local name="$1"
  if [[ -z "${!name:-}" ]]; then
    echo "Missing required env var: $name" >&2
    exit 1
  fi
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Required command not found: $1" >&2
    exit 1
  fi
}

json_escape() {
  python3 -c 'import json,sys; print(json.dumps(sys.stdin.read())[1:-1])'
}

render_template() {
  local input="$1"
  local output="$2"
  python3 - "$input" "$output" <<'PY'
import os
import pathlib
import sys

src = pathlib.Path(sys.argv[1]).read_text()
replacements = {
    "${{TEAMS_APP_ID}}": os.environ["TEAMS_APP_ID"],
    "${{MICROSOFT_APP_ID}}": os.environ["MICROSOFT_APP_ID"],
    "${{BOT_DOMAIN}}": os.environ["BOT_DOMAIN"],
}
for key, value in replacements.items():
    src = src.replace(key, value)
pathlib.Path(sys.argv[2]).write_text(src)
PY
}

require_cmd az
require_cmd python3

require_var AZURE_SUBSCRIPTION_ID
require_var AZURE_RESOURCE_GROUP
require_var AZURE_LOCATION
require_var APP_DISPLAY_NAME
require_var APP_UNIQUE_NAME
require_var BOT_NAME
require_var BOT_DISPLAY_NAME
require_var BOT_DOMAIN
require_var OAUTH_CONNECTION_NAME
require_var OAUTH_SCOPES

BOT_SKU="${BOT_SKU:-F0}"
INCLUDE_EXTERNAL_ITEM_READ_ALL="${INCLUDE_EXTERNAL_ITEM_READ_ALL:-false}"
if [[ "$INCLUDE_EXTERNAL_ITEM_READ_ALL" != "true" && "$INCLUDE_EXTERNAL_ITEM_READ_ALL" != "false" ]]; then
  echo "INCLUDE_EXTERNAL_ITEM_READ_ALL must be true or false." >&2
  exit 1
fi

if [[ -z "${TEAMS_APP_ID:-}" ]]; then
  TEAMS_APP_ID="$(uuidgen | tr '[:upper:]' '[:lower:]')"
fi
export TEAMS_APP_ID

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

APP_PARAMS="$TMP_DIR/01-app-registration.parameters.json"
BOT_PARAMS="$TMP_DIR/02-bot.parameters.json"

cat > "$APP_PARAMS" <<JSON
{
  "contentVersion": "1.0.0.0",
  "parameters": {
    "appDisplayName": { "value": "$(printf '%s' "$APP_DISPLAY_NAME" | json_escape)" },
    "appUniqueName": { "value": "$(printf '%s' "$APP_UNIQUE_NAME" | json_escape)" },
    "includeExternalItemReadAll": { "value": $INCLUDE_EXTERNAL_ITEM_READ_ALL }
  }
}
JSON

echo "Using subscription: $AZURE_SUBSCRIPTION_ID"
az account set --subscription "$AZURE_SUBSCRIPTION_ID"

echo "Ensuring resource group: $AZURE_RESOURCE_GROUP ($AZURE_LOCATION)"
az group create \
  --name "$AZURE_RESOURCE_GROUP" \
  --location "$AZURE_LOCATION" \
  --output none

echo "Deploying Entra app registration..."
APP_OUTPUT="$(az deployment group create \
  --resource-group "$AZURE_RESOURCE_GROUP" \
  --template-file "$SCRIPT_DIR/01-app-registration.bicep" \
  --parameters @"$APP_PARAMS" \
  --query properties.outputs \
  --output json)"

MICROSOFT_APP_ID="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["applicationClientId"]["value"])' <<<"$APP_OUTPUT")"
MICROSOFT_APP_TENANT_ID="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["microsoftAppTenantId"]["value"])' <<<"$APP_OUTPUT")"
APP_OBJECT_ID="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["applicationObjectId"]["value"])' <<<"$APP_OUTPUT")"
export MICROSOFT_APP_ID
export MICROSOFT_APP_TENANT_ID

# identifierUris には appId が必要なため Bicep では設定できない。
# webApplicationInfo.resource / tokenExchangeUrl と完全一致させる。
APPLICATION_ID_URI="api://${BOT_DOMAIN}/botid-${MICROSOFT_APP_ID}"
echo "Setting Application ID URI for Teams SSO: ${APPLICATION_ID_URI}"
az ad app update \
  --id "$MICROSOFT_APP_ID" \
  --identifier-uris "$APPLICATION_ID_URI"

# preAuthorizedApplications は oauth2PermissionScopes と同一 Bicep オペレーションで設定すると
# Graph API がスコープをまだ認識できないためエラーになる。スコープ登録後にここで設定する。
# Teams desktop/web: 1fec8e78-... Teams web: 5e3ce6c0-...
ACCESS_AS_USER_SCOPE_ID='bce82e58-a3ad-4a76-9e71-2dbf2b0cdb72'
echo "Configuring preAuthorizedApplications for Teams SSO..."
az rest \
  --method PATCH \
  --url "https://graph.microsoft.com/v1.0/applications/${APP_OBJECT_ID}" \
  --headers "Content-Type=application/json" \
  --body "{
    \"api\": {
      \"preAuthorizedApplications\": [
        {
          \"appId\": \"1fec8e78-bce4-4aaf-ab1b-5451cc387264\",
          \"delegatedPermissionIds\": [\"${ACCESS_AS_USER_SCOPE_ID}\"]
        },
        {
          \"appId\": \"5e3ce6c0-2b1f-4285-8d4b-75ee78787346\",
          \"delegatedPermissionIds\": [\"${ACCESS_AS_USER_SCOPE_ID}\"]
        }
      ]
    }
  }"

echo "Creating client secret for app: $MICROSOFT_APP_ID"
SECRET_OUTPUT="$(az ad app credential reset \
  --id "$MICROSOFT_APP_ID" \
  --display-name "${APP_UNIQUE_NAME}-secret" \
  --years 1 \
  --output json)"
MICROSOFT_APP_PASSWORD="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["password"])' <<<"$SECRET_OUTPUT")"

cat > "$BOT_PARAMS" <<JSON
{
  "contentVersion": "1.0.0.0",
  "parameters": {
    "botName": { "value": "$(printf '%s' "$BOT_NAME" | json_escape)" },
    "botDisplayName": { "value": "$(printf '%s' "$BOT_DISPLAY_NAME" | json_escape)" },
    "botDomain": { "value": "$(printf '%s' "$BOT_DOMAIN" | json_escape)" },
    "microsoftAppId": { "value": "$MICROSOFT_APP_ID" },
    "microsoftAppTenantId": { "value": "$MICROSOFT_APP_TENANT_ID" },
    "microsoftAppPassword": { "value": "$(printf '%s' "$MICROSOFT_APP_PASSWORD" | json_escape)" },
    "oauthConnectionName": { "value": "$(printf '%s' "$OAUTH_CONNECTION_NAME" | json_escape)" },
    "oauthScopes": { "value": "$(printf '%s' "$OAUTH_SCOPES" | json_escape)" },
    "applicationIdUri": { "value": "$(printf '%s' "$APPLICATION_ID_URI" | json_escape)" },
    "skuName": { "value": "$(printf '%s' "$BOT_SKU" | json_escape)" }
  }
}
JSON

echo "Deploying Azure Bot and Teams channel..."
BOT_OUTPUT="$(az deployment group create \
  --resource-group "$AZURE_RESOURCE_GROUP" \
  --template-file "$SCRIPT_DIR/02-bot.bicep" \
  --parameters @"$BOT_PARAMS" \
  --query properties.outputs \
  --output json)"

MANIFEST_DIR="$REPO_ROOT/teams/generated"
PACKAGE_DIR="$MANIFEST_DIR/package"
mkdir -p "$PACKAGE_DIR"
render_template "$REPO_ROOT/teams/manifest.template.json" "$MANIFEST_DIR/manifest.json"
cp "$MANIFEST_DIR/manifest.json" "$PACKAGE_DIR/manifest.json"

PACKAGE_READY=true
if [[ -f "$REPO_ROOT/teams/icons/color.png" ]]; then
  cp "$REPO_ROOT/teams/icons/color.png" "$PACKAGE_DIR/color.png"
else
  PACKAGE_READY=false
fi

if [[ -f "$REPO_ROOT/teams/icons/outline.png" ]]; then
  cp "$REPO_ROOT/teams/icons/outline.png" "$PACKAGE_DIR/outline.png"
else
  PACKAGE_READY=false
fi

if [[ "$PACKAGE_READY" == "true" && -x "$(command -v zip)" ]]; then
  (cd "$PACKAGE_DIR" && zip -q -r ../teams-app.zip manifest.json color.png outline.png)
fi

echo
echo "Deployment completed."
echo
echo "Azure outputs:"
python3 -c 'import json,sys
data = json.load(sys.stdin)
for key, value in data.items():
    print("  {}: {}".format(key, value.get("value")))' <<<"$BOT_OUTPUT"

echo
echo "Generated Teams manifest:"
echo "  teams/generated/manifest.json"
echo "  teams/generated/package/manifest.json"
if [[ "$PACKAGE_READY" == "true" ]]; then
  echo "  teams/generated/teams-app.zip"
else
  echo "  teams/generated/teams-app.zip was not created because teams/icons/color.png or teams/icons/outline.png is missing."
fi
echo
echo "Add these values to local.settings.json or your app settings:"
cat <<EOF
  MicrosoftAppId=$MICROSOFT_APP_ID
  MicrosoftAppPassword=$MICROSOFT_APP_PASSWORD
  MicrosoftAppTenantId=$MICROSOFT_APP_TENANT_ID
  TEAMS_OAUTH_CONNECTION_NAME=$OAUTH_CONNECTION_NAME
  TEAMS_GRAPH_OBO_SCOPES=https://graph.microsoft.com/.default
EOF
echo
echo "Important:"
echo "  - Store MicrosoftAppPassword securely. It is shown only now."
echo "  - Grant admin consent for Graph delegated permissions if required by your tenant."
echo "  - Upload teams/generated/teams-app.zip, or create a zip containing manifest.json, color.png, and outline.png."
