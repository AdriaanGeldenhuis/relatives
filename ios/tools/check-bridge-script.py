#!/usr/bin/env python3
"""Checks that the iOS app embeds an exact copy of the Android tracking bridge script.

Run from the repository root:  python3 ios/tools/check-bridge-script.py
"""
import pathlib
import re
import sys

root = pathlib.Path(__file__).resolve().parents[2]
android = (root / "App Files/app/src/main/assets/tracking-bridge.js").read_text(encoding="utf-8")
swift = (root / "ios/Relatives/Bridge/BridgeScripts.swift").read_text(encoding="utf-8")
match = re.search(r'static let trackingBridge = #"""\n(.*?)\n"""#', swift, re.S)
if not match:
    sys.exit("trackingBridge literal not found in BridgeScripts.swift")
if match.group(1) + "\n" != android:
    sys.exit("BridgeScripts.trackingBridge differs from the Android tracking-bridge.js")
print("The iOS copy of tracking-bridge.js matches the Android one.")
