#!/usr/bin/env python3
"""Apply WERD's explicit Android backup exclusions to the generated Capacitor project."""
from pathlib import Path
import shutil
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
ANDROID = ROOT / "android"
MANIFEST = ANDROID / "app/src/main/AndroidManifest.xml"
XML_SOURCE = ROOT / "resources/android/xml"

if not MANIFEST.is_file():
    raise SystemExit("Generated AndroidManifest.xml was not found.")

android_ns = "{http://schemas.android.com/apk/res/android}"
ET.register_namespace("android", "http://schemas.android.com/apk/res/android")
tree = ET.parse(MANIFEST)
manifest = tree.getroot()
application = manifest.find("application")
if application is None:
    raise SystemExit("Generated Android manifest has no application element.")

application.set(android_ns + "allowBackup", "false")
application.set(android_ns + "fullBackupContent", "@xml/wird_full_backup_rules")
application.set(android_ns + "dataExtractionRules", "@xml/wird_data_extraction_rules")
tree.write(MANIFEST, encoding="utf-8", xml_declaration=True)

destination = ANDROID / "app/src/main/res/xml"
destination.mkdir(parents=True, exist_ok=True)
for name in ("wird_full_backup_rules.xml", "wird_data_extraction_rules.xml"):
    source = XML_SOURCE / name
    if not source.is_file():
        raise SystemExit(f"Required backup rules file is missing: {source}")
    shutil.copy2(source, destination / name)

# Reparse the generated manifest and rule resources; fail the build on drift.
verify = ET.parse(MANIFEST).getroot().find("application")
if verify is None or verify.get(android_ns + "allowBackup") != "false":
    raise SystemExit("android:allowBackup=false was not applied.")
if verify.get(android_ns + "fullBackupContent") != "@xml/wird_full_backup_rules":
    raise SystemExit("Legacy full-backup rules reference is missing.")
if verify.get(android_ns + "dataExtractionRules") != "@xml/wird_data_extraction_rules":
    raise SystemExit("Android 12+ extraction rules reference is missing.")
for name in ("wird_full_backup_rules.xml", "wird_data_extraction_rules.xml"):
    ET.parse(destination / name)

print("WERD Android cloud-backup and device-transfer data exclusions verified.")
