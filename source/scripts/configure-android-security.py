#!/usr/bin/env python3
"""Apply WERD's Android secure-storage plugin and explicit backup exclusions."""
from pathlib import Path
import re
import shutil
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
ANDROID = ROOT / "android"
MANIFEST = ANDROID / "app/src/main/AndroidManifest.xml"
VARIABLES = ANDROID / "variables.gradle"
JAVA_TEMPLATE = ROOT / "resources/android/java/WirdSecureStoragePlugin.java.tpl"
XML_SOURCE = ROOT / "resources/android/xml"

if not MANIFEST.is_file():
    raise SystemExit("Generated AndroidManifest.xml was not found.")
if not VARIABLES.is_file():
    raise SystemExit("Generated Android variables.gradle was not found.")

variables_text = VARIABLES.read_text(encoding="utf-8")
min_sdk_pattern = re.compile(r"(?m)^(\s*minSdkVersion\s*=\s*)(\d+)(\s*)$")
min_sdk_matches = list(min_sdk_pattern.finditer(variables_text))
if len(min_sdk_matches) != 1:
    raise SystemExit("Expected exactly one minSdkVersion entry in generated variables.gradle.")
min_sdk_match = min_sdk_matches[0]
if int(min_sdk_match.group(2)) < 23:
    variables_text = variables_text[:min_sdk_match.start()] + min_sdk_match.group(1) + "23" + min_sdk_match.group(3) + variables_text[min_sdk_match.end():]
    VARIABLES.write_text(variables_text, encoding="utf-8")
main_files = list((ANDROID / "app/src/main").rglob("MainActivity.java"))
if len(main_files) != 1:
    raise SystemExit(f"Expected exactly one generated MainActivity.java, found {len(main_files)}.")

main_file = main_files[0]
main_text = main_file.read_text(encoding="utf-8")
match = re.search(r"(?m)^package\s+([A-Za-z0-9_.]+)\s*;", main_text)
if not match:
    raise SystemExit("MainActivity.java has no Java package declaration.")
package = match.group(1)
package_dir = ANDROID / "app/src/main/java" / Path(*package.split("."))
package_dir.mkdir(parents=True, exist_ok=True)
plugin_file = package_dir / "WirdSecureStoragePlugin.java"
plugin_text = JAVA_TEMPLATE.read_text(encoding="utf-8").replace("__PACKAGE__", package)
plugin_file.write_text(plugin_text, encoding="utf-8")

import_line = f"import {package}.WirdSecureStoragePlugin;"
if import_line not in main_text:
    package_line = match.group(0)
    main_text = main_text.replace(package_line, package_line + "\n\n" + import_line, 1)

if "registerPlugin(WirdSecureStoragePlugin.class);" not in main_text:
    if re.search(r"public\s+void\s+onCreate\s*\(\s*Bundle\s+savedInstanceState\s*\)", main_text):
        target = "super.onCreate(savedInstanceState);"
        if target not in main_text:
            raise SystemExit("Existing onCreate method does not contain the expected super call.")
        main_text = main_text.replace(target, "registerPlugin(WirdSecureStoragePlugin.class);\n        " + target, 1)
    else:
        if "import android.os.Bundle;" not in main_text:
            main_text = main_text.replace(import_line, "import android.os.Bundle;\\n" + import_line, 1)
        # Recompute offsets after editing imports; a stale match would splice
        # the class into the middle of an import statement.
        class_match = re.search(r"(public\\s+class\\s+MainActivity\\s+extends\\s+BridgeActivity\\s*)\\{", main_text)
        if not class_match:
            raise SystemExit("Could not safely patch MainActivity class declaration.")
        replacement = (
            class_match.group(1) + "{\\n"
            "    @Override\\n"
            "    public void onCreate(Bundle savedInstanceState) {\\n"
            "        registerPlugin(WirdSecureStoragePlugin.class);\\n"
            "        super.onCreate(savedInstanceState);\\n"
            "    }\\n"
            "}"
        )
        main_text = main_text[:class_match.start()] + replacement + main_text[class_match.end():]
main_file.write_text(main_text, encoding="utf-8")

android_ns = "{http://schemas.android.com/apk/res/android}"
tree = ET.parse(MANIFEST)
manifest_root = tree.getroot()
application = manifest_root.find("application")
if application is None:
    raise SystemExit("Android manifest has no application element.")
application.set(android_ns + "allowBackup", "false")
application.set(android_ns + "dataExtractionRules", "@xml/wird_data_extraction_rules")
application.set(android_ns + "fullBackupContent", "@xml/wird_full_backup_rules")
ET.register_namespace("android", "http://schemas.android.com/apk/res/android")
tree.write(MANIFEST, encoding="utf-8", xml_declaration=True)

xml_dest = ANDROID / "app/src/main/res/xml"
xml_dest.mkdir(parents=True, exist_ok=True)
for name in ("wird_data_extraction_rules.xml", "wird_full_backup_rules.xml"):
    source = XML_SOURCE / name
    if not source.is_file():
        raise SystemExit(f"Missing Android backup rules file: {source}")
    shutil.copy2(source, xml_dest / name)

print("Applied WERD Android Keystore plugin and cloud/device-transfer backup exclusions.")
