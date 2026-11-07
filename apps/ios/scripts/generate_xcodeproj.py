#!/usr/bin/env python3
"""Generates apps/ios/MyBrain.xcodeproj (project.pbxproj + shared scheme) deterministically.

The project is small and Xcode is not available in every environment this repo is developed in,
so the project file is generated from this script instead of being hand-edited. project.yml
describes the same project for XcodeGen users (`xcodegen generate` in apps/ios); either works.

    python3 apps/ios/scripts/generate_xcodeproj.py

Re-run after adding or removing Swift files under MyBrain/ or MyBrainUITests/.
"""
from __future__ import annotations

import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT / "MyBrain.xcodeproj"
APP = "MyBrain"
UITESTS = "MyBrainUITests"
BUNDLE_ID = "jp.mybrain.ios"
DEPLOYMENT = "17.0"


def oid(*parts: str) -> str:
    return hashlib.md5("::".join(parts).encode()).hexdigest()[:24].upper()


def q(value: str) -> str:
    if value and all(c.isalnum() or c in "._/$" for c in value):
        return value
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def swift_files(folder: str) -> list[str]:
    return sorted(str(p.relative_to(ROOT)) for p in (ROOT / folder).rglob("*.swift"))


app_sources = swift_files("MyBrain")
uitest_sources = swift_files("MyBrainUITests")
resources = [
    ("MyBrain/Resources/Assets.xcassets", "folder.assetcatalog", "<group>"),
    ("MyBrain/Resources/PrivacyInfo.xcprivacy", "text.xml", "<group>"),
    # Single source of truth shared with the web app's cssVars.
    ("../web/design_tokens.json", "text.json", "SOURCE_ROOT"),
]

objects: dict[str, dict] = {}
order: list[tuple[str, str]] = []


def add(isa: str, key: str, body: dict) -> str:
    ident = oid(isa, key)
    objects[ident] = {"isa": isa, **body}
    order.append((isa, ident))
    return ident


def file_ref(path: str, file_type: str, tree: str = "<group>") -> str:
    name = Path(path).name
    body = {"lastKnownFileType": file_type, "path": name if tree == "<group>" else path, "sourceTree": tree}
    if tree != "<group>":
        body["name"] = name
    return add("PBXFileReference", path, body)


# --- File references -------------------------------------------------------------------------
refs = {path: file_ref(path, "sourcecode.swift") for path in app_sources + uitest_sources}
for path, file_type, tree in resources:
    refs[path] = file_ref(path, file_type, tree)
info_plist = file_ref("MyBrain/Resources/Info.plist", "text.plist.xml")
app_product = add("PBXFileReference", "product.app", {"explicitFileType": "wrapper.application", "includeInIndex": "0", "path": f"{APP}.app", "sourceTree": "BUILT_PRODUCTS_DIR"})
uitest_product = add("PBXFileReference", "product.uitests", {"explicitFileType": "wrapper.cfbundle", "includeInIndex": "0", "path": f"{UITESTS}.xctest", "sourceTree": "BUILT_PRODUCTS_DIR"})
package_folder = add("PBXFileReference", "package.folder", {"lastKnownFileType": "wrapper", "path": "MyBrainKit", "sourceTree": "<group>"})

# --- Groups ----------------------------------------------------------------------------------
def group(key: str, children: list[str], path: str | None = None, name: str | None = None) -> str:
    body: dict = {"children": children, "sourceTree": "<group>"}
    if path:
        body["path"] = path
    if name:
        body["name"] = name
    return add("PBXGroup", key, body)


def folder_group(folder: str) -> str:
    """Nested groups mirroring MyBrain/<sub>/ so files keep their on-disk layout."""
    base = ROOT / folder
    children = []
    for sub in sorted(p for p in base.iterdir() if p.is_dir() and not p.name.endswith(".xcassets")):
        sub_rel = str(sub.relative_to(ROOT))
        items = [refs[p] for p in app_sources if str(Path(p).parent) == sub_rel]
        items += [refs[p] for p, _, tree in resources if tree == "<group>" and str(Path(p).parent) == sub_rel]
        if sub.name == "Resources":
            items.append(info_plist)
        children.append(group(sub_rel, items, path=sub.name))
    return group(folder, children, path=folder)


app_group = folder_group("MyBrain")
uitest_group = group(UITESTS, [refs[p] for p in uitest_sources], path=UITESTS)
shared_group = group("Shared", [refs["../web/design_tokens.json"]], name="Shared (apps/web)")
products_group = group("Products", [app_product, uitest_product], name="Products")
packages_group = group("Packages", [package_folder], name="Packages")
main_group = group("main", [app_group, uitest_group, shared_group, packages_group, products_group])

# --- Packages --------------------------------------------------------------------------------
package_ref = add("XCLocalSwiftPackageReference", "MyBrainKit", {"relativePath": "MyBrainKit"})
package_product = add("XCSwiftPackageProductDependency", "MyBrainKit.product", {"package": package_ref, "productName": "MyBrainKit"})

# --- Build phases ----------------------------------------------------------------------------
def build_file(target: str, path: str, ref: str) -> str:
    return add("PBXBuildFile", f"{target}:{path}", {"fileRef": ref})


app_sources_phase = add("PBXSourcesBuildPhase", "app.sources", {
    "buildActionMask": "2147483647",
    "files": [build_file(APP, p, refs[p]) for p in app_sources],
    "runOnlyForDeploymentPostprocessing": "0",
})
app_resources_phase = add("PBXResourcesBuildPhase", "app.resources", {
    "buildActionMask": "2147483647",
    "files": [build_file(APP, p, refs[p]) for p, _, _ in resources],
    "runOnlyForDeploymentPostprocessing": "0",
})
kit_build_file = add("PBXBuildFile", "app:MyBrainKit", {"productRef": package_product})
app_frameworks_phase = add("PBXFrameworksBuildPhase", "app.frameworks", {
    "buildActionMask": "2147483647",
    "files": [kit_build_file],
    "runOnlyForDeploymentPostprocessing": "0",
})
uitest_sources_phase = add("PBXSourcesBuildPhase", "uitests.sources", {
    "buildActionMask": "2147483647",
    "files": [build_file(UITESTS, p, refs[p]) for p in uitest_sources],
    "runOnlyForDeploymentPostprocessing": "0",
})
uitest_frameworks_phase = add("PBXFrameworksBuildPhase", "uitests.frameworks", {"buildActionMask": "2147483647", "files": [], "runOnlyForDeploymentPostprocessing": "0"})
uitest_resources_phase = add("PBXResourcesBuildPhase", "uitests.resources", {"buildActionMask": "2147483647", "files": [], "runOnlyForDeploymentPostprocessing": "0"})

# --- Build settings --------------------------------------------------------------------------
project_common = {
    "ALWAYS_SEARCH_USER_PATHS": "NO",
    "ASSETCATALOG_COMPILER_GENERATE_SWIFT_ASSET_SYMBOL_EXTENSIONS": "YES",
    "CLANG_ANALYZER_NONNULL": "YES",
    "CLANG_ENABLE_MODULES": "YES",
    "CLANG_ENABLE_OBJC_ARC": "YES",
    "CLANG_WARN_DOCUMENTATION_COMMENTS": "YES",
    "CLANG_WARN_UNGUARDED_AVAILABILITY": "YES_AGGRESSIVE",
    "COPY_PHASE_STRIP": "NO",
    "ENABLE_STRICT_OBJC_MSGSEND": "YES",
    "ENABLE_USER_SCRIPT_SANDBOXING": "YES",
    "GCC_C_LANGUAGE_STANDARD": "gnu17",
    "GCC_NO_COMMON_BLOCKS": "YES",
    "IPHONEOS_DEPLOYMENT_TARGET": DEPLOYMENT,
    "LOCALIZATION_PREFERS_STRING_CATALOGS": "YES",
    "MTL_FAST_MATH": "YES",
    "SDKROOT": "iphoneos",
    "SWIFT_VERSION": "5.0",
}
project_debug = {**project_common,
    "DEBUG_INFORMATION_FORMAT": "dwarf",
    "ENABLE_TESTABILITY": "YES",
    "GCC_DYNAMIC_NO_PIC": "NO",
    "GCC_OPTIMIZATION_LEVEL": "0",
    "GCC_PREPROCESSOR_DEFINITIONS": ["DEBUG=1", "$(inherited)"],
    "MTL_ENABLE_DEBUG_INFO": "INCLUDE_SOURCE",
    "ONLY_ACTIVE_ARCH": "YES",
    "SWIFT_ACTIVE_COMPILATION_CONDITIONS": "DEBUG $(inherited)",
    "SWIFT_OPTIMIZATION_LEVEL": "-Onone",
}
project_release = {**project_common,
    "DEBUG_INFORMATION_FORMAT": "dwarf-with-dsym",
    "ENABLE_NS_ASSERTIONS": "NO",
    "MTL_ENABLE_DEBUG_INFO": "NO",
    "SWIFT_COMPILATION_MODE": "wholemodule",
    "VALIDATE_PRODUCT": "YES",
}
app_settings = {
    "ASSETCATALOG_COMPILER_APPICON_NAME": "AppIcon",
    "ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME": "AccentColor",
    "CODE_SIGN_STYLE": "Automatic",
    "CURRENT_PROJECT_VERSION": "1",
    "DEVELOPMENT_TEAM": "",
    "ENABLE_PREVIEWS": "YES",
    "GENERATE_INFOPLIST_FILE": "NO",
    "INFOPLIST_FILE": "MyBrain/Resources/Info.plist",
    "LD_RUNPATH_SEARCH_PATHS": ["$(inherited)", "@executable_path/Frameworks"],
    "MARKETING_VERSION": "0.1.0",
    "PRODUCT_BUNDLE_IDENTIFIER": BUNDLE_ID,
    "PRODUCT_NAME": "$(TARGET_NAME)",
    "SUPPORTED_PLATFORMS": "iphoneos iphonesimulator",
    "SUPPORTS_MACCATALYST": "NO",
    "SWIFT_EMIT_LOC_STRINGS": "YES",
    "SWIFT_STRICT_CONCURRENCY": "minimal",
    "TARGETED_DEVICE_FAMILY": "1,2",
}
uitest_settings = {
    "CODE_SIGN_STYLE": "Automatic",
    "CURRENT_PROJECT_VERSION": "1",
    "DEVELOPMENT_TEAM": "",
    "GENERATE_INFOPLIST_FILE": "YES",
    "MARKETING_VERSION": "0.1.0",
    "PRODUCT_BUNDLE_IDENTIFIER": f"{BUNDLE_ID}.uitests",
    "PRODUCT_NAME": "$(TARGET_NAME)",
    "SWIFT_EMIT_LOC_STRINGS": "NO",
    "TARGETED_DEVICE_FAMILY": "1,2",
    "TEST_TARGET_NAME": APP,
}


def config_list(key: str, debug: dict, release: dict) -> str:
    d = add("XCBuildConfiguration", f"{key}.Debug", {"buildSettings": debug, "name": "Debug"})
    r = add("XCBuildConfiguration", f"{key}.Release", {"buildSettings": release, "name": "Release"})
    return add("XCConfigurationList", key, {"buildConfigurations": [d, r], "defaultConfigurationIsVisible": "0", "defaultConfigurationName": "Release"})


project_configs = config_list("project", project_debug, project_release)
app_configs = config_list("app", app_settings, app_settings)
uitest_configs = config_list("uitests", uitest_settings, uitest_settings)

# --- Targets ---------------------------------------------------------------------------------
app_target_id = oid("PBXNativeTarget", APP)
project_id = oid("PBXProject", "project")
proxy = add("PBXContainerItemProxy", "uitests->app", {"containerPortal": project_id, "proxyType": "1", "remoteGlobalIDString": app_target_id, "remoteInfo": APP})
dependency = add("PBXTargetDependency", "uitests->app", {"target": app_target_id, "targetProxy": proxy})

add("PBXNativeTarget", APP, {
    "buildConfigurationList": app_configs,
    "buildPhases": [app_sources_phase, app_frameworks_phase, app_resources_phase],
    "buildRules": [],
    "dependencies": [],
    "name": APP,
    "packageProductDependencies": [package_product],
    "productName": APP,
    "productReference": app_product,
    "productType": "com.apple.product-type.application",
})
uitest_target_id = add("PBXNativeTarget", UITESTS, {
    "buildConfigurationList": uitest_configs,
    "buildPhases": [uitest_sources_phase, uitest_frameworks_phase, uitest_resources_phase],
    "buildRules": [],
    "dependencies": [dependency],
    "name": UITESTS,
    "productName": UITESTS,
    "productReference": uitest_product,
    "productType": "com.apple.product-type.bundle.ui-testing",
})
add("PBXProject", "project", {
    "attributes": {
        "BuildIndependentTargetsInParallel": "1",
        "LastSwiftUpdateCheck": "1500",
        "LastUpgradeCheck": "1500",
        "TargetAttributes": {
            app_target_id: {"CreatedOnToolsVersion": "15.0"},
            uitest_target_id: {"CreatedOnToolsVersion": "15.0", "TestTargetID": app_target_id},
        },
    },
    "buildConfigurationList": project_configs,
    "compatibilityVersion": "Xcode 14.0",
    "developmentRegion": "ja",
    "hasScannedForEncodings": "0",
    "knownRegions": ["ja", "en", "Base"],
    "mainGroup": main_group,
    "packageReferences": [package_ref],
    "productRefGroup": products_group,
    "projectDirPath": "",
    "projectRoot": "",
    "targets": [app_target_id, uitest_target_id],
})

# --- Serialization (OpenStep plist, the format Xcode writes) ----------------------------------
def render(value, indent: int) -> str:
    pad = "\t" * indent
    if isinstance(value, dict):
        lines = ["{"]
        for key in value:
            lines.append(f"{pad}\t{q(key)} = {render(value[key], indent + 1)};")
        lines.append(pad + "}")
        return "\n".join(lines)
    if isinstance(value, list):
        if not value:
            return "(\n" + pad + ")"
        return "(\n" + "".join(f"{pad}\t{render(item, indent + 1)},\n" for item in value) + pad + ")"
    return q(str(value))


def render_object(ident: str, body: dict) -> str:
    ordered = {"isa": body["isa"], **{k: v for k, v in sorted(body.items()) if k != "isa"}}
    return f"\t\t{ident} = {render(ordered, 2)};"


sections = []
for isa in sorted({isa for isa, _ in order}):
    ids = sorted(ident for kind, ident in order if kind == isa)
    sections.append(f"\n/* Begin {isa} section */\n" + "\n".join(render_object(i, objects[i]) for i in ids) + f"\n/* End {isa} section */")

pbxproj = (
    "// !$*UTF8*$!\n{\n\tarchiveVersion = 1;\n\tclasses = {\n\t};\n\tobjectVersion = 60;\n\tobjects = {\n"
    + "\n".join(sections)
    + f"\n\t}};\n\trootObject = {project_id};\n}}\n"
)

scheme = f"""<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion = "1500" version = "1.7">
   <BuildAction parallelizeBuildables = "YES" buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry buildForTesting = "YES" buildForRunning = "YES" buildForProfiling = "YES" buildForArchiving = "YES" buildForAnalyzing = "YES">
            <BuildableReference BuildableIdentifier = "primary" BlueprintIdentifier = "{app_target_id}" BuildableName = "{APP}.app" BlueprintName = "{APP}" ReferencedContainer = "container:{APP}.xcodeproj">
            </BuildableReference>
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv = "YES" shouldAutocreateTestPlan = "YES">
      <Testables>
         <TestableReference skipped = "NO">
            <BuildableReference BuildableIdentifier = "primary" BlueprintIdentifier = "MyBrainKitTests" BuildableName = "MyBrainKitTests" BlueprintName = "MyBrainKitTests" ReferencedContainer = "container:MyBrainKit">
            </BuildableReference>
         </TestableReference>
         <TestableReference skipped = "NO">
            <BuildableReference BuildableIdentifier = "primary" BlueprintIdentifier = "{uitest_target_id}" BuildableName = "{UITESTS}.xctest" BlueprintName = "{UITESTS}" ReferencedContainer = "container:{APP}.xcodeproj">
            </BuildableReference>
         </TestableReference>
      </Testables>
   </TestAction>
   <LaunchAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle = "0" useCustomWorkingDirectory = "NO" ignoresPersistentStateOnLaunch = "NO" debugDocumentVersioning = "YES" debugServiceExtension = "internal" allowLocationSimulation = "YES">
      <BuildableProductRunnable runnableDebuggingMode = "0">
         <BuildableReference BuildableIdentifier = "primary" BlueprintIdentifier = "{app_target_id}" BuildableName = "{APP}.app" BlueprintName = "{APP}" ReferencedContainer = "container:{APP}.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </LaunchAction>
   <ProfileAction buildConfiguration = "Release" shouldUseLaunchSchemeArgsEnv = "YES" savedToolIdentifier = "" useCustomWorkingDirectory = "NO" debugDocumentVersioning = "YES">
      <BuildableProductRunnable runnableDebuggingMode = "0">
         <BuildableReference BuildableIdentifier = "primary" BlueprintIdentifier = "{app_target_id}" BuildableName = "{APP}.app" BlueprintName = "{APP}" ReferencedContainer = "container:{APP}.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </ProfileAction>
   <AnalyzeAction buildConfiguration = "Debug">
   </AnalyzeAction>
   <ArchiveAction buildConfiguration = "Release" revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
"""

(PROJECT / "xcshareddata/xcschemes").mkdir(parents=True, exist_ok=True)
(PROJECT / "project.pbxproj").write_text(pbxproj, encoding="utf-8")
(PROJECT / "xcshareddata/xcschemes" / f"{APP}.xcscheme").write_text(scheme, encoding="utf-8")
print(f"wrote {PROJECT.relative_to(ROOT.parent.parent)} ({len(objects)} objects, {len(app_sources)} app sources, {len(uitest_sources)} UI test sources)")
