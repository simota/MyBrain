#!/usr/bin/env python3
"""Static checks for MyBrain.xcodeproj when Xcode is unavailable (Linux CI / cloud sessions).

Parses project.pbxproj as an OpenStep property list and verifies that every object reference
resolves, every file reference points at a file that exists on disk (resolving group paths),
every Swift file under MyBrain/ and MyBrainUITests/ is compiled by exactly one target, and the
local Swift package and scheme references are consistent. This does not replace `xcodebuild`.

    python3 apps/ios/scripts/validate_xcodeproj.py
"""
from __future__ import annotations

import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PBXPROJ = ROOT / "MyBrain.xcodeproj/project.pbxproj"
SCHEME = ROOT / "MyBrain.xcodeproj/xcshareddata/xcschemes/MyBrain.xcscheme"
ID = re.compile(r"^[0-9A-F]{24}$")


class Parser:
    def __init__(self, text: str):
        self.text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
        self.text = re.sub(r"^//.*$", "", self.text, flags=re.M)
        self.pos = 0

    def ws(self):
        while self.pos < len(self.text) and self.text[self.pos].isspace():
            self.pos += 1

    def expect(self, char: str):
        self.ws()
        if self.text[self.pos] != char:
            raise SyntaxError(f"expected {char!r} at {self.pos}: {self.text[self.pos:self.pos + 40]!r}")
        self.pos += 1

    def value(self):
        self.ws()
        char = self.text[self.pos]
        if char == "{":
            self.pos += 1
            result = {}
            while True:
                self.ws()
                if self.text[self.pos] == "}":
                    self.pos += 1
                    return result
                key = self.value()
                self.expect("=")
                result[key] = self.value()
                self.expect(";")
        if char == "(":
            self.pos += 1
            items = []
            while True:
                self.ws()
                if self.text[self.pos] == ")":
                    self.pos += 1
                    return items
                items.append(self.value())
                self.ws()
                if self.text[self.pos] == ",":
                    self.pos += 1
        if char == '"':
            self.pos += 1
            out = []
            while self.text[self.pos] != '"':
                if self.text[self.pos] == "\\":
                    self.pos += 1
                out.append(self.text[self.pos])
                self.pos += 1
            self.pos += 1
            return "".join(out)
        match = re.compile(r"[A-Za-z0-9_$./:+-]+").match(self.text, self.pos)
        if not match:
            raise SyntaxError(f"unexpected {self.text[self.pos:self.pos + 40]!r}")
        self.pos = match.end()
        return match.group(0)


def main() -> int:
    errors: list[str] = []
    root = Parser(PBXPROJ.read_text(encoding="utf-8")).value()
    objects: dict = root["objects"]

    def walk(value, owner):
        if isinstance(value, dict):
            for key, item in value.items():
                if ID.match(key) and key not in objects and owner != "TargetAttributes":
                    errors.append(f"{owner}: unknown id key {key}")
                walk(item, key)
        elif isinstance(value, list):
            for item in value:
                walk(item, owner)
        elif isinstance(value, str) and ID.match(value) and value not in objects:
            errors.append(f"{owner}: dangling reference {value}")

    walk(objects, "objects")
    if root.get("rootObject") not in objects:
        errors.append("rootObject missing")

    parents: dict[str, str] = {}
    for ident, obj in objects.items():
        if obj.get("isa") in ("PBXGroup", "PBXVariantGroup"):
            for child in obj.get("children", []):
                if child in parents:
                    errors.append(f"{child} is in two groups")
                parents[child] = ident

    def resolved_path(ident: str) -> Path | None:
        obj = objects[ident]
        tree = obj.get("sourceTree")
        path = obj.get("path", "")
        if tree == "SOURCE_ROOT":
            return ROOT / path
        if tree != "<group>":
            return None
        parts = [path]
        current = ident
        while current in parents:
            current = parents[current]
            if objects[current].get("path"):
                parts.append(objects[current]["path"])
        return ROOT.joinpath(*reversed([p for p in parts if p]))

    compiled: dict[str, int] = {}
    for ident, obj in objects.items():
        if obj.get("isa") == "PBXFileReference" and obj.get("sourceTree") in ("<group>", "SOURCE_ROOT"):
            path = resolved_path(ident)
            if path is None or not path.exists():
                errors.append(f"missing file for reference {ident}: {path}")
        if obj.get("isa") == "PBXSourcesBuildPhase":
            for build_file in obj.get("files", []):
                ref = objects[build_file].get("fileRef")
                path = resolved_path(ref)
                compiled[str(path.resolve())] = compiled.get(str(path.resolve()), 0) + 1

    on_disk = [p for folder in ("MyBrain", "MyBrainUITests") for p in (ROOT / folder).rglob("*.swift")]
    for path in on_disk:
        count = compiled.get(str(path.resolve()), 0)
        if count != 1:
            errors.append(f"{path.relative_to(ROOT)} compiled {count} times (expected 1)")

    packages = [o for o in objects.values() if o.get("isa") == "XCLocalSwiftPackageReference"]
    for package in packages:
        if not (ROOT / package["relativePath"] / "Package.swift").exists():
            errors.append(f"local package {package['relativePath']} has no Package.swift")

    target_ids = {i for i, o in objects.items() if o.get("isa") == "PBXNativeTarget"}
    scheme = ET.parse(SCHEME)
    for ref in scheme.iter("BuildableReference"):
        container = ref.get("ReferencedContainer", "")
        if container.endswith(".xcodeproj") and ref.get("BlueprintIdentifier") not in target_ids:
            errors.append(f"scheme references unknown target {ref.get('BlueprintIdentifier')}")
        if container == "container:MyBrainKit" and "testTarget(name: \"MyBrainKitTests\"" not in (ROOT / "MyBrainKit/Package.swift").read_text():
            errors.append("scheme references a package test target that Package.swift does not declare")

    for ident in target_ids:
        settings = [objects[c]["buildSettings"] for c in objects[objects[ident]["buildConfigurationList"]]["buildConfigurations"]]
        for setting in settings:
            plist = setting.get("INFOPLIST_FILE")
            if plist and not (ROOT / plist).exists():
                errors.append(f"INFOPLIST_FILE {plist} missing")

    if errors:
        print("\n".join(errors))
        return 1
    print(f"OK: {len(objects)} objects, {len(target_ids)} targets, {sum(compiled.values())} compiled sources, all references resolve")
    return 0


if __name__ == "__main__":
    sys.exit(main())
