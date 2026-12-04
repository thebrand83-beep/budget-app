#!/bin/bash
# runs the custom-categories UI test in the app's local preview mode on all 5 platforms
cd "$(dirname "$0")"; for p in chrome firefox webkit iphone android; do echo "== $p"; MODE=local PLATFORM=$p timeout 300 python3 ui_custom_cats.py 2>&1 | grep -v "^PASS"; done
