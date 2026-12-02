#!/bin/bash
# Build Notes.swift for the iOS simulator, install it, and screenshot a list of states on an iPad and an iPhone, in
# light and dark. Output: design/out/ios/<device>/<state>-<appearance>.png. Needs Xcode with an iOS 27 simulator.
#   shots.sh [state ...]      (default: every state below)
set -euo pipefail
cd "$(dirname "$0")"
OUT="$(cd .. && pwd)/out/ios"; BUILD="$(pwd)/.build"; APP="$BUILD/Notes.app"; BID="design.notes.prototype"
SDK=$(xcrun --sdk iphonesimulator --show-sdk-path)
mkdir -p "$APP" "$OUT"
xcrun swiftc -parse-as-library -swift-version 5 -O -sdk "$SDK" -target arm64-apple-ios27.0-simulator Notes.swift -o "$APP/Notes"
cat > "$APP/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$BID</string><key>CFBundleExecutable</key><string>Notes</string>
<key>CFBundleName</key><string>Notes</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1</string>
<key>MinimumOSVersion</key><string>27.0</string><key>UILaunchScreen</key><dict/>
<key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
<key>UISupportedInterfaceOrientations</key><array><string>UIInterfaceOrientationPortrait</string><string>UIInterfaceOrientationLandscapeLeft</string><string>UIInterfaceOrientationLandscapeRight</string></array>
<key>UISupportedInterfaceOrientations~ipad</key><array><string>UIInterfaceOrientationPortrait</string><string>UIInterfaceOrientationLandscapeLeft</string><string>UIInterfaceOrientationLandscapeRight</string></array>
</dict></plist>
PLIST
codesign --force -s - "$APP" >/dev/null 2>&1 || true

# state name | --keys script | devices (ipad,iphone)
STATES=(
 "all|many,select:1|ipad"
 "list|many,col:content|iphone"
 "folders|many,col:sidebar|iphone"
 "note|many,select:2|iphone"
 "search|many,search:oat lemons|ipad"
 "nosearch|many,search:zzzzqq|iphone"
 "folder|many,view:Recipes,select:4|ipad"
 "empty|empty|ipad"
 "deleted|many,view:deleted,select:9|ipad"
 "move|many,select:2,menu:move|ipad"
 "newfolder|many,newfolder|ipad"
 "newfolder-error|many,newfolder-error|iphone"
 "deletefolder|many,view:Recipes,alert:deletefolder|ipad"
 "forever|many,view:deleted,select:9,alert:forever|ipad"
 "failed|many,select:1,failed|ipad"
 "loadfail|loadfail,col:content|iphone"
 "toast|many,toast:deleted|ipad"
 "longcontent|many,longcontent|iphone"
)
DEVICES=("ipad|iPad Pro 11-inch (M5)" "iphone|iPhone 17")
WANT=("$@")
for d in "${DEVICES[@]}"; do
  kind=${d%%|*}; name=${d#*|}
  udid=$(xcrun simctl list devices available | awk -v n="$name" '/-- iOS 27/{ok=1;next} /^-- /{ok=0} ok && index($0,n" (")' | head -1 | grep -oE '[0-9A-F-]{36}')
  xcrun simctl boot "$udid" 2>/dev/null || true; xcrun simctl bootstatus "$udid" -b >/dev/null
  xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 >/dev/null 2>&1 || true
  xcrun simctl install "$udid" "$APP"; mkdir -p "$OUT/$kind"
  xcrun simctl launch "$udid" "$BID" >/dev/null; sleep 6   # first launch on a fresh boot is slow
  for appearance in light dark; do
    xcrun simctl ui "$udid" appearance $appearance
    for s in "${STATES[@]}"; do
      IFS='|' read -r sname keys devs <<<"$s"
      [[ "$devs" == "$kind" || "$devs" == "both" ]] || continue
      if [ ${#WANT[@]} -gt 0 ] && [[ ! " ${WANT[*]} " == *" $sname "* ]]; then continue; fi
      xcrun simctl launch --terminate-running-process "$udid" "$BID" --keys "$keys" >/dev/null; sleep 3.5
      xcrun simctl io "$udid" screenshot "$OUT/$kind/$sname-$appearance.png" >/dev/null 2>&1
    done
  done
  xcrun simctl shutdown "$udid" 2>/dev/null || true
done
echo "Captured to $OUT"
