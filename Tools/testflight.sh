#!/bin/bash
set +x
set -euo pipefail
umask 077

usage() {
  cat <<'EOF'
Usage: bash Tools/testflight.sh check|archive|validate|upload

  check     Build an unsigned Release archive locally. No Apple account needed.
  archive   Build a signed archive using the Mac's existing signing assets.
  validate  Sign and export an IPA, then validate it with App Store Connect.
  upload    Sign and deliver the archive to App Store Connect for TestFlight.

  archive, validate, upload: APPLE_TEAM_ID (10-character developer team ID)
  validate, upload: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH
                    ASC_KEY_PATH must be the path to a local team API .p8 file.
  Optional: BUILD_NUMBER (override the project's numeric build number)
            OUTPUT_DIR (default: .build/testflight in the project)

Each run keeps its archive in a new directory. Validation and upload allow
Xcode to update signing profiles. Upload does not assign a tester group.
EOF
}

fail() { printf 'Error: %s\n' "$1" >&2; exit 1; }
[[ $# -eq 1 ]] || { usage >&2; exit 2; }
case "$1" in
  -h|--help) usage; exit 0 ;;
  check|archive|validate|upload) mode=$1 ;;
  *) usage >&2; exit 2 ;;
esac

if [[ -n ${BUILD_NUMBER:-} && ! ${BUILD_NUMBER} =~ ^[1-9][0-9]*$ ]]; then
  fail "BUILD_NUMBER must be a positive integer."
fi
if [[ $mode != check ]]; then
  [[ ${APPLE_TEAM_ID:-} =~ ^[A-Z0-9]{10}$ ]] || fail "Set APPLE_TEAM_ID to the signing team's ID."
fi
if [[ $mode == validate || $mode == upload ]]; then
  [[ ${ASC_KEY_ID:-} =~ ^[A-Z0-9]{10}$ ]] || fail "Set ASC_KEY_ID to the team API key's ID."
  [[ ${ASC_ISSUER_ID:-} =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]] || fail "Set ASC_ISSUER_ID to the team API issuer UUID."
  [[ -f ${ASC_KEY_PATH:-} && -r ${ASC_KEY_PATH:-} ]] || fail "ASC_KEY_PATH must point to a readable local key file."
  key_dir=$(cd -P -- "$(dirname -- "$ASC_KEY_PATH")" && pwd)
  key_path="$key_dir/$(basename -- "$ASC_KEY_PATH")"
fi

[[ $(uname -s) == Darwin ]] || fail "Run this script on macOS with Xcode 26 or newer."
xcode_version=$(xcrun xcodebuild -version)
sdk_version=$(xcrun --sdk iphoneos --show-sdk-version)
[[ $xcode_version =~ ^Xcode[[:space:]]+([0-9]+) ]] && (( BASH_REMATCH[1] >= 26 )) || fail "Select Xcode 26 or newer with DEVELOPER_DIR or xcode-select."
[[ $sdk_version =~ ^([0-9]+) ]] && (( BASH_REMATCH[1] >= 26 )) || fail "An iOS 26 or newer device SDK is required."

root=$(cd -- "$(dirname -- "$0")/.." && pwd)
output_dir=${OUTPUT_DIR:-"$root/.build/testflight"}
mkdir -p -- "$output_dir"
output_dir=$(cd -- "$output_dir" && pwd)
run_dir=$(mktemp -d "$output_dir/run.XXXXXXXX")
archive="$run_dir/Touchline.xcarchive"
printf 'Build output: %s\n' "$run_dir"

build=(xcrun xcodebuild -project "$root/Touchline.xcodeproj" -scheme Touchline
       -configuration Release -destination 'generic/platform=iOS' -archivePath "$archive")
if [[ $mode == check ]]; then
  build+=(CODE_SIGNING_ALLOWED=NO)
else
  build+=(CODE_SIGN_STYLE=Automatic "DEVELOPMENT_TEAM=$APPLE_TEAM_ID")
fi
if [[ -n ${BUILD_NUMBER:-} ]]; then build+=("CURRENT_PROJECT_VERSION=$BUILD_NUMBER"); fi
if [[ $mode == validate || $mode == upload ]]; then
  auth=(-allowProvisioningUpdates -authenticationKeyPath "$key_path"
        -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
  build+=("${auth[@]}")
fi
"${build[@]}" archive

app_info="$archive/Products/Applications/Touchline.app/Info.plist"
plist=/usr/libexec/PlistBuddy
bundle=$("$plist" -c 'Print :CFBundleIdentifier' "$app_info")
version=$("$plist" -c 'Print :CFBundleShortVersionString' "$app_info")
number=$("$plist" -c 'Print :CFBundleVersion' "$app_info")
printf 'Archived %s %s (%s)\n' "$bundle" "$version" "$number"
if [[ $mode == archive || $mode == check ]]; then exit 0; fi

# Keep the archive, exported IPA and Xcode logs. Only remove temporary files
# created by this invocation. The original .p8 never leaves its location.
scratch=$(mktemp -d "$run_dir/export-options.XXXXXXXX")
options="$scratch/options.plist"
key_link="$scratch/AuthKey_${ASC_KEY_ID}.p8"
cleanup() {
  rm -f -- "$key_link" "$options"
  rmdir -- "$scratch" || :
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
destination=export
if [[ $mode == upload ]]; then destination=upload; fi
plutil -create xml1 "$options"
plutil -insert method -string app-store-connect "$options"
plutil -insert destination -string "$destination" "$options"
plutil -insert teamID -string "$APPLE_TEAM_ID" "$options"
plutil -insert signingStyle -string automatic "$options"
plutil -insert manageAppVersionAndBuildNumber -bool NO "$options"
xcrun xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$options" \
  -exportPath "$run_dir/export" "${auth[@]}"

if [[ $mode == validate ]]; then
  shopt -s nullglob
  ipas=("$run_dir"/export/*.ipa)
  [[ ${#ipas[@]} -eq 1 ]] || fail "Expected one exported IPA."
  ln -s -- "$key_path" "$key_link"
  API_PRIVATE_KEYS_DIR="$scratch" xcrun altool --validate-app -f "${ipas[0]}" -t ios \
    --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID"
  printf 'App Store Connect validation succeeded for %s %s (%s).\n' "$bundle" "$version" "$number"
else
  printf 'Upload completed for %s %s (%s). Check TestFlight for Apple processing status.\n' "$bundle" "$version" "$number"
fi
