#!/usr/bin/env python3
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

try:
    import tomllib
except ModuleNotFoundError:
    tomllib = None

DOCS = (
    "mobile/README.md",
    "mobile/lib/domain/README.md",
    "mobile/lib/infrastructure/README.md",
    "native/README.md",
    "docs/docs/developer/quality.md",
)
STALE_MARKERS = (
    "module_template",
    "lib/modules",
    "lib/shared",
    "mvvm",
    "assets/i18n/en-us.json",
)
GENERATED_OUTPUT_PREFIXES = ("build/", "dist/", "include/")
DISALLOWED_DOMAIN_PREFIXES = (
    "presentation",
    "pages",
    "widgets",
    "routing",
    "infrastructure",
    "providers",
    "repositories",
)
PRESENTATION_PREFIXES = ("presentation", "pages", "widgets", "routing")
DIRECTIVE_RE = re.compile(r"^\s*(?:import|export)\s+(.*?);", re.MULTILINE | re.DOTALL)
PART_OF_RE = re.compile(r"""^\s*part\s+of\s+['"]([^'"]+)['"]""", re.MULTILINE)
URI_RE = re.compile(r"""['"]([^'"]+)['"]""")
ARCHITECTURE_DEBT_CEILING = 63
ARCHITECTURE_DEBT_FILES_CEILING = 25
BACKTICK_RE = re.compile(r"`([^`\n]+)`")
MARKDOWN_LINK_RE = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")
MISE_ABSOLUTE_RE = re.compile(
    r"^mise\s+//(?:(mobile|native):)?([A-Za-z0-9][A-Za-z0-9:_-]*)(?:\s|$)"
)
MISE_RUN_RE = re.compile(
    r"^mise\s+run\s+([A-Za-z0-9][A-Za-z0-9:_-]*)(?:\s|$)"
)
PRIVATE_KEY_RE = re.compile(
    rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----"
)
TEXT_SUFFIXES = {
    ".dart",
    ".py",
    ".sh",
    ".md",
    ".mdx",
    ".json",
    ".yaml",
    ".yml",
    ".toml",
    ".rs",
    ".kt",
    ".java",
    ".xml",
    ".plist",
    ".gradle",
    ".proto",
    ".m",
    ".h",
    ".txt",
    ".svg",
}
SKIP_DIRS = {
    ".git",
    ".dart_tool",
    ".gradle",
    "build",
    "node_modules",
    "Pods",
    ".venv",
}


def load_json(path):
    def reject_duplicates(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"duplicate key: {key}")
            result[key] = value
        return result

    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=reject_duplicates)


def task_names(config_path):
    if not config_path.is_file():
        return None
    content = config_path.read_text(encoding="utf-8")
    if tomllib is None:
        return task_names_from_text(content)
    try:
        data = tomllib.loads(content)
    except tomllib.TOMLDecodeError:
        return None
    names = set()
    for name, config in data.get("tasks", {}).items():
        names.add(name)
        if isinstance(config, dict):
            alias = config.get("alias")
            if isinstance(alias, str):
                names.add(alias)
            aliases = config.get("aliases")
            if isinstance(aliases, list):
                names.update(item for item in aliases if isinstance(item, str))
    return names


def task_names_from_text(content):
    names = set()
    current = None
    for line in content.splitlines():
        stripped = line.strip()
        header = re.match(r"^\[tasks\.(.+?)\]\s*(?:#.*)?$", stripped)
        if header:
            current = header.group(1).strip().strip('"').strip("'")
            names.add(current)
            continue
        if current is None:
            continue
        if re.match(r"^\[", stripped):
            current = None
            continue
        alias = re.match(r"""^alias\s*=\s*['"]([^'"]+)['"]""", stripped)
        if alias:
            names.add(alias.group(1))
            continue
        aliases = re.match(r"^aliases\s*=\s*\[(.*)\]\s*(?:#.*)?$", stripped)
        if aliases:
            names.update(re.findall(r"""['"]([^'"]+)['"]""", aliases.group(1)))
    return names


def config_for_doc(doc_path, repo_root):
    current = doc_path.parent
    while True:
        candidate = current / "mise.toml"
        if candidate.is_file():
            return candidate
        if current == repo_root or current.parent == current:
            break
        current = current.parent
    return repo_root / "mise.toml"


def command_problem(command, doc_path, repo_root, task_cache):
    absolute = MISE_ABSOLUTE_RE.match(command)
    relative = MISE_RUN_RE.match(command)
    if absolute:
        root = absolute.group(1)
        task = absolute.group(2)
        config = (
            repo_root / root / "mise.toml" if root else repo_root / "mise.toml"
        )
    elif relative:
        task = relative.group(1)
        config = config_for_doc(doc_path, repo_root)
    elif command.startswith("mise ") and "//" in command:
        return f"unparseable task command: {command}"
    else:
        return None
    if config not in task_cache:
        task_cache[config] = task_names(config)
    names = task_cache[config]
    if names is None:
        return f"{doc_path.relative_to(repo_root)}: missing task config {config.relative_to(repo_root)}"
    if task not in names:
        return f"{doc_path.relative_to(repo_root)}: unknown task {task} in {config.relative_to(repo_root)}"
    return None


def path_problem(token, doc_path, repo_root):
    if "/" not in token:
        return False
    if token.startswith(("http:", "https:", "mailto:", "package:", "dart:", "#", "/", "@", "-")):
        return False
    if ":" in token or any(char in token for char in " \t*{}<>|()=,;"):
        return False
    if token.startswith(GENERATED_OUTPUT_PREFIXES):
        return False
    candidates = (
        doc_path.parent / token,
        repo_root / token,
        repo_root / "mobile" / token,
        repo_root / "native" / token,
    )
    return not any(candidate.resolve().exists() for candidate in candidates)


def audit_docs(repo_root):
    problems = []
    task_cache = {}
    for relative in DOCS:
        doc_path = repo_root / relative
        if not doc_path.is_file():
            problems.append(f"missing scoped document: {relative}")
            continue
        text = doc_path.read_text(encoding="utf-8")
        lowered = text.lower()
        for marker in STALE_MARKERS:
            if marker in lowered:
                problems.append(f"{relative}: stale architecture marker {marker}")
        commands = set(BACKTICK_RE.findall(text))
        commands.update(
            line.strip()
            for line in text.splitlines()
            if line.strip().startswith("mise ")
        )
        for token in commands:
            if token.startswith("mise "):
                problem = command_problem(token, doc_path, repo_root, task_cache)
                if problem:
                    problems.append(problem)
            elif path_problem(token, doc_path, repo_root):
                problems.append(f"{relative}: missing path reference {token}")
        for target in MARKDOWN_LINK_RE.findall(text):
            if target.startswith(("http:", "https:", "mailto:", "#", "/")):
                continue
            clean = target.split("#", 1)[0].split("?", 1)[0]
            if not clean:
                continue
            if not (doc_path.parent / clean).resolve().exists():
                problems.append(f"{relative}: broken relative link {target}")
    return {
        "passed": not problems,
        "summary": f"{len(DOCS)} documents, {len(problems)} integrity issues",
        "issues": problems[:25],
    }


def count_imports(root, disallowed):
    counts = {}
    if not root.is_dir():
        return counts
    library_root = (root.parents[1] / "lib").resolve()

    def dependency_group(target, path):
        if target.startswith("package:immich_mobile/"):
            return target[len("package:immich_mobile/") :].split("/", 1)[0]
        if target.startswith("."):
            resolved = (path.parent / target).resolve()
            try:
                return resolved.relative_to(library_root).parts[0]
            except (ValueError, IndexError):
                return None
        return None

    for path in sorted(root.rglob("*.dart")):
        count = 0
        content = path.read_text(encoding="utf-8")
        for directive in DIRECTIVE_RE.finditer(content):
            for target in URI_RE.findall(directive.group(1)):
                if dependency_group(target, path) in disallowed:
                    count += 1
        for target in PART_OF_RE.findall(content):
            if dependency_group(target, path) in disallowed:
                count += 1
        if count:
            counts[str(path.relative_to(root.parents[1]))] = count
    return counts


def audit_architecture(repo_root):
    problems = []
    mobile = repo_root / "mobile"
    allowlist_path = mobile / "scripts" / "domain_import_allowlist.json"
    current = count_imports(mobile / "lib" / "domain", DISALLOWED_DOMAIN_PREFIXES)
    allowlist = {}
    if not allowlist_path.is_file():
        problems.append("missing domain_import_allowlist.json")
    else:
        try:
            raw = load_json(allowlist_path)
            if not isinstance(raw, dict):
                raise ValueError("allowlist must be an object")
            for key, value in raw.items():
                if not isinstance(key, str) or not isinstance(value, int) or value < 1:
                    raise ValueError("allowlist entries must be positive integers")
                allowlist[key] = value
        except (OSError, ValueError, json.JSONDecodeError) as error:
            problems.append(f"invalid allowlist: {error}")
    if not current and not allowlist:
        problems.append("no domain files scanned")
    for file, count in current.items():
        allowed = allowlist.get(file, 0)
        if count > allowed:
            problems.append(f"{file}: {count} out-of-layer imports exceed budget {allowed}")
    for file, allowed in allowlist.items():
        count = current.get(file, 0)
        if allowed > count:
            problems.append(f"{file}: stale allowlist entry {allowed} > actual {count}")
    total_debt = sum(current.values())
    if total_debt > ARCHITECTURE_DEBT_CEILING:
        problems.append(
            f"legacy debt {total_debt} exceeds ceiling {ARCHITECTURE_DEBT_CEILING}"
        )
    if len(current) > ARCHITECTURE_DEBT_FILES_CEILING:
        problems.append(
            f"debt files {len(current)} exceed ceiling {ARCHITECTURE_DEBT_FILES_CEILING}"
        )
    infrastructure = mobile / "lib" / "infrastructure"
    presentation_imports = count_imports(infrastructure, PRESENTATION_PREFIXES)
    for file, count in presentation_imports.items():
        problems.append(f"{file}: {count} infrastructure-to-presentation imports")
    return {
        "passed": not problems,
        "summary": (
            f"legacy debt {total_debt} imports in {len(current)} files; "
            f"{len(problems)} boundary issues"
        ),
        "legacy_debt_imports": total_debt,
        "legacy_debt_files": len(current),
        "issues": problems[:25],
    }


def audit_i18n(repo_root):
    def catalog_ok(value):
        if not isinstance(value, dict):
            return False
        for key, item in value.items():
            if not isinstance(key, str):
                return False
            if isinstance(item, dict):
                if not catalog_ok(item):
                    return False
            elif not isinstance(item, str):
                return False
        return True

    def sorted_recursively(value):
        if not isinstance(value, dict):
            return True
        return list(value) == sorted(value) and all(
            sorted_recursively(item) for item in value.values()
        )

    def leaves(value, prefix=""):
        result = {}
        for key, item in value.items():
            path = f"{prefix}.{key}" if prefix else key
            if isinstance(item, dict):
                result.update(leaves(item, path))
            else:
                result[path] = item
        return result

    problems = []
    i18n = repo_root / "i18n"
    en_path = i18n / "en.json"
    zh_path = i18n / "zh_Hans.json"
    baseline_path = repo_root / "mobile" / "scripts" / "i18n_baseline.json"
    en = None
    zh = None
    if not en_path.is_file():
        problems.append("missing i18n/en.json")
    else:
        try:
            en = load_json(en_path)
            if not catalog_ok(en):
                raise ValueError("source catalog must map strings to strings or nested catalogs")
            if not sorted_recursively(en):
                problems.append("i18n/en.json keys are not sorted")
        except (ValueError, json.JSONDecodeError) as error:
            problems.append(f"invalid i18n/en.json: {error}")
    locale_files = sorted(i18n.glob("*.json")) if i18n.is_dir() else []
    for locale_path in locale_files:
        try:
            locale = load_json(locale_path)
            if not catalog_ok(locale):
                raise ValueError("locale catalog must map strings to strings or nested catalogs")
            if locale_path == zh_path:
                zh = locale
        except (ValueError, json.JSONDecodeError) as error:
            problems.append(f"invalid i18n/{locale_path.name}: {error}")
    translated = 0
    missing = []
    extra = []
    empty = []
    baseline = None
    if zh is None:
        problems.append("missing valid i18n/zh_Hans.json")
    elif isinstance(en, dict):
        en_leaves = leaves(en)
        zh_leaves = leaves(zh)
        common = set(en_leaves) & set(zh_leaves)
        missing = sorted(set(en_leaves) - set(zh_leaves))
        extra = sorted(set(zh_leaves) - set(en_leaves))
        empty = sorted(
            key
            for key in common
            if not isinstance(zh_leaves[key], str) or not zh_leaves[key].strip()
        )
        translated = len(common) - len(empty)
        if not baseline_path.is_file():
            problems.append("missing i18n_baseline.json")
        else:
            try:
                baseline_data = load_json(baseline_path)
                baseline = baseline_data.get("zh_Hans_translated_min")
                if not isinstance(baseline, int) or baseline < 1:
                    raise ValueError("baseline must be a positive integer")
                if translated < baseline:
                    problems.append(
                        f"zh_Hans translated keys {translated} below baseline {baseline}"
                    )
            except (ValueError, json.JSONDecodeError) as error:
                problems.append(f"invalid i18n_baseline.json: {error}")
    return {
        "passed": not problems,
        "summary": (
            f"{len(locale_files)} locale files; zh_Hans translated {translated}; "
            f"missing {len(missing)}, extra {len(extra)}, empty {len(empty)}, "
            f"baseline {baseline}"
        ),
        "zh_Hans_translated": translated,
        "zh_Hans_baseline": baseline,
        "zh_Hans_missing": missing,
        "zh_Hans_extra": extra,
        "zh_Hans_empty": empty,
        "issues": problems[:25],
    }


def resolve_local_ref(document, reference):
    current = document
    for part in reference[2:].split("/"):
        key = part.replace("~1", "/").replace("~0", "~")
        if isinstance(current, dict):
            if key not in current:
                return False
            current = current[key]
        elif isinstance(current, list):
            if not key.isdigit() or int(key) >= len(current):
                return False
            current = current[int(key)]
        else:
            return False
    return True


def audit_openapi(repo_root):
    problems = []
    spec_path = repo_root / "open-api" / "immich-openapi-specs.json"
    if not spec_path.is_file():
        return {
            "passed": False,
            "summary": "missing open-api/immich-openapi-specs.json",
            "issues": ["missing spec"],
        }
    try:
        spec = load_json(spec_path)
    except (ValueError, json.JSONDecodeError) as error:
        return {
            "passed": False,
            "summary": "spec does not parse",
            "issues": [str(error)],
        }
    if not isinstance(spec, dict) or not str(spec.get("openapi", "")).startswith("3."):
        problems.append("missing OpenAPI 3.x version marker")
    dangling = []
    external = 0

    def walk(node):
        nonlocal external
        if isinstance(node, dict):
            for key, value in node.items():
                if key == "$ref" and isinstance(value, str):
                    if value.startswith("#/"):
                        if not resolve_local_ref(spec, value):
                            dangling.append(value)
                    elif not value.startswith("#"):
                        external += 1
                else:
                    walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(spec)
    for ref in sorted(set(dangling)):
        problems.append(f"dangling reference: {ref}")
    operations = []

    def collect_operations(node):
        if isinstance(node, dict):
            operation_id = node.get("operationId")
            if isinstance(operation_id, str):
                operations.append(operation_id)
            for value in node.values():
                collect_operations(value)
        elif isinstance(node, list):
            for value in node:
                collect_operations(value)

    collect_operations(spec)
    paths = spec.get("paths", {}) if isinstance(spec, dict) else {}
    if not isinstance(paths, dict) or not paths:
        problems.append("no paths found")
        paths = {}
    duplicated = sorted(
        {item for item in operations if operations.count(item) > 1}
    )
    for operation_id in duplicated:
        problems.append(f"duplicate operationId: {operation_id}")
    schemas = (
        spec.get("components", {}).get("schemas", {})
        if isinstance(spec, dict)
        else {}
    )
    if not isinstance(schemas, dict):
        schemas = {}
    return {
        "passed": not problems,
        "summary": (
            f"{len(paths)} paths, {len(operations)} operations, {len(schemas)} schemas, "
            f"{len(set(dangling))} dangling refs, {len(duplicated)} duplicate ids"
        ),
        "external_refs": external,
        "issues": problems[:25],
    }


def audit_secrets(repo_root):
    candidates = []
    try:
        output = subprocess.run(
            [
                "git",
                "-C",
                str(repo_root),
                "ls-files",
                "-z",
                "--",
                "mobile",
                "native",
                "i18n",
                "open-api",
                "docs",
                "README.md",
                "CONTRIBUTING.md",
            ],
            check=True,
            capture_output=True,
            timeout=30,
        ).stdout
        candidates = [
            repo_root / item.decode("utf-8")
            for item in output.split(b"\0")
            if item
        ]
    except (OSError, subprocess.SubprocessError):
        for directory in ("mobile", "native", "i18n", "open-api", "docs"):
            base = repo_root / directory
            if base.is_dir():
                candidates.extend(
                    path
                    for path in base.rglob("*")
                    if not any(part in SKIP_DIRS for part in path.parts)
                )
    findings = []
    scanned = 0
    for path in candidates:
        if not path.is_file() or path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        try:
            data = path.read_bytes()
        except OSError:
            continue
        scanned += 1
        if PRIVATE_KEY_RE.search(data):
            findings.append(str(path.relative_to(repo_root)))
    problems = [f"private key material: {item}" for item in findings]
    return {
        "passed": not problems,
        "summary": f"{scanned} text files scanned, {len(findings)} private-key findings",
        "issues": problems[:25],
    }


def audit(repo_root):
    repo_root = Path(repo_root).resolve()
    return {
        "docs": audit_docs(repo_root),
        "architecture": audit_architecture(repo_root),
        "i18n": audit_i18n(repo_root),
        "openapi": audit_openapi(repo_root),
        "secrets": audit_secrets(repo_root),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--json", action="store_true")
    parser.add_argument(
        "--repo",
        default=str(Path(__file__).resolve().parents[2]),
    )
    args = parser.parse_args()
    report = audit(args.repo)
    if args.json:
        print(json.dumps(report, indent=2, sort_keys=True, ensure_ascii=False))
    else:
        for name, result in report.items():
            status = "PASS" if result["passed"] else "FAIL"
            print(f"{status} {name}: {result['summary']}")
            for issue in result.get("issues", []):
                print(f"  - {issue}")
    return 0 if all(result["passed"] for result in report.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
