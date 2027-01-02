#!/usr/bin/env python3
import json
import tempfile
import unittest
from pathlib import Path

import check_quality


def write(root, relative, content):
    path = root / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    return path


def docs_repo(root):
    write(root, "README.md", "# Fixture\n")
    write(root, "mobile/mise.toml", '[tasks.analyze]\nrun = "true"\n[tasks."quality:repo"]\nrun = "true"\n')
    write(root, "native/mise.toml", '[tasks.build]\nrun = "true"\n')
    write(root, "mobile/lib/domain/x.dart", "class Domain {}\n")
    write(root, "mobile/lib/infrastructure/x.dart", "class Infrastructure {}\n")
    write(
        root,
        "mobile/README.md",
        "# Mobile\n\nSee [domain](lib/domain/README.md) and `lib/domain/`.\n\n"
        "Run `mise //mobile:analyze` and `mise //mobile:quality:repo`.\n",
    )
    write(
        root,
        "mobile/lib/domain/README.md",
        "# Domain\n\nSee [quality](../../../docs/docs/developer/quality.md).\n",
    )
    write(
        root,
        "mobile/lib/infrastructure/README.md",
        "# Infrastructure\n\nUse `lib/domain/` and `mise //mobile:analyze`.\n",
    )
    write(root, "native/README.md", "# Native\n\nRun `mise run build`.\n")
    write(
        root,
        "docs/docs/developer/quality.md",
        "# Quality\n\nSee [README](../../../README.md) and `mobile/README.md`.\n",
    )
    return root


def architecture_repo(root):
    write(
        root,
        "mobile/lib/domain/a.dart",
        "import 'package:immich_mobile/infrastructure/repositories/x.dart';\n",
    )
    write(root, "mobile/lib/infrastructure/r.dart", "import 'dart:async';\n")
    write(root, "mobile/scripts/domain_import_allowlist.json", '{"lib/domain/a.dart": 1}\n')
    return root


def i18n_repo(root):
    write(root, "i18n/en.json", '{"a": "A", "b": "B"}\n')
    write(root, "i18n/zh_Hans.json", '{"a": "甲", "b": "乙"}\n')
    write(
        root,
        "mobile/scripts/i18n_baseline.json",
        '{"zh_Hans_translated_min": 2}\n',
    )
    return root


def openapi_repo(root):
    spec = {
        "openapi": "3.1.0",
        "paths": {
            "/ok": {
                "get": {
                    "operationId": "getOk",
                    "responses": {
                        "200": {
                            "description": "ok",
                            "content": {
                                "application/json": {
                                    "schema": {"$ref": "#/components/schemas/Ok"}
                                }
                            },
                        }
                    },
                }
            }
        },
        "components": {"schemas": {"Ok": {"type": "object"}}},
    }
    write(root, "open-api/immich-openapi-specs.json", json.dumps(spec))
    return root


class DocumentationTests(unittest.TestCase):
    def test_fallback_task_parser_handles_aliases(self):
        names = check_quality.task_names_from_text(
            '[tasks.analyze]\n'
            'alias = "lint"\n'
            '[tasks."quality:repo"]\n'
            'aliases = ["quality", "q"]\n'
            '[other]\n'
            'alias = "ignored"\n'
        )
        self.assertEqual({"analyze", "lint", "quality:repo", "quality", "q"}, names)

    def test_valid_fixture_passes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = docs_repo(Path(directory))
            result = check_quality.audit_docs(root)
            self.assertTrue(result["passed"], result)

    def test_missing_path_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = docs_repo(Path(directory))
            with (root / "mobile/README.md").open("a", encoding="utf-8") as handle:
                handle.write("\nSee `missing/path.dart`.\n")
            result = check_quality.audit_docs(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("missing path" in issue for issue in result["issues"]))

    def test_generated_output_path_is_not_a_source_path(self):
        with tempfile.TemporaryDirectory() as directory:
            root = docs_repo(Path(directory))
            with (root / "docs/docs/developer/quality.md").open("a", encoding="utf-8") as handle:
                handle.write("\nBuild output is written to `dist/`.\n")
            result = check_quality.audit_docs(root)
            self.assertTrue(result["passed"], result)

    def test_broken_relative_link_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = docs_repo(Path(directory))
            with (root / "mobile/README.md").open("a", encoding="utf-8") as handle:
                handle.write("\n[broken](missing.md)\n")
            result = check_quality.audit_docs(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("broken relative link" in issue for issue in result["issues"]))

    def test_stale_marker_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = docs_repo(Path(directory))
            with (root / "mobile/README.md").open("a", encoding="utf-8") as handle:
                handle.write("\nEnsure module_template is used.\n")
            result = check_quality.audit_docs(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("stale architecture" in issue for issue in result["issues"]))

    def test_unknown_task_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = docs_repo(Path(directory))
            with (root / "mobile/README.md").open("a", encoding="utf-8") as handle:
                handle.write("\nRun `mise //mobile:not_a_task`.\n")
            result = check_quality.audit_docs(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("unknown task" in issue for issue in result["issues"]))

    def test_unknown_task_in_code_fence_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = docs_repo(Path(directory))
            with (root / "mobile/README.md").open("a", encoding="utf-8") as handle:
                handle.write("\n```bash\nmise //mobile:not_a_task\n```\n")
            result = check_quality.audit_docs(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("unknown task" in issue for issue in result["issues"]))


class ArchitectureTests(unittest.TestCase):
    def test_valid_fixture_passes_and_reports_debt(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            result = check_quality.audit_architecture(root)
            self.assertTrue(result["passed"], result)
            self.assertEqual(result["legacy_debt_imports"], 1)
            self.assertEqual(result["legacy_debt_files"], 1)

    def test_new_import_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            with (root / "mobile/lib/domain/a.dart").open("a", encoding="utf-8") as handle:
                handle.write("import 'package:immich_mobile/providers/x.dart';\n")
            result = check_quality.audit_architecture(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("exceed budget" in issue for issue in result["issues"]))

    def test_stale_allowlist_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            write(root, "mobile/scripts/domain_import_allowlist.json", '{"lib/domain/a.dart": 2}\n')
            result = check_quality.audit_architecture(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("stale allowlist" in issue for issue in result["issues"]))

    def test_infrastructure_presentation_import_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            write(
                root,
                "mobile/lib/infrastructure/r.dart",
                "import 'package:immich_mobile/presentation/widgets/x.dart';\n",
            )
            result = check_quality.audit_architecture(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("infrastructure-to-presentation" in issue for issue in result["issues"]))

    def test_relative_domain_import_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            write(
                root,
                "mobile/lib/domain/b.dart",
                "import '../presentation/widgets/x.dart';\n",
            )
            result = check_quality.audit_architecture(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("lib/domain/b.dart" in issue for issue in result["issues"]))

    def test_conditional_import_second_uri_is_counted(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            write(
                root,
                "mobile/lib/domain/b.dart",
                "import 'dart:io' if (dart.library.io) "
                "'package:immich_mobile/providers/x.dart';\n",
            )
            result = check_quality.audit_architecture(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("lib/domain/b.dart" in issue for issue in result["issues"]))

    def test_export_of_outer_layer_is_counted(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            write(
                root,
                "mobile/lib/domain/b.dart",
                "export 'package:immich_mobile/infrastructure/x.dart';\n",
            )
            result = check_quality.audit_architecture(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("lib/domain/b.dart" in issue for issue in result["issues"]))

    def test_part_of_outer_library_is_counted(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            write(
                root,
                "mobile/lib/domain/b.dart",
                "part of '../infrastructure/x.dart';\n",
            )
            result = check_quality.audit_architecture(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("lib/domain/b.dart" in issue for issue in result["issues"]))

    def test_allowlist_cannot_raise_import_ceiling(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            line = "import 'package:immich_mobile/infrastructure/repositories/x.dart';\n"
            write(root, "mobile/lib/domain/a.dart", line * 64)
            write(root, "mobile/scripts/domain_import_allowlist.json", '{"lib/domain/a.dart": 64}\n')
            result = check_quality.audit_architecture(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("exceeds ceiling 63" in issue for issue in result["issues"]))

    def test_allowlist_cannot_raise_file_ceiling(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            allowlist = {}
            for index in range(26):
                relative = f"lib/domain/file_{index}.dart"
                write(
                    root,
                    f"mobile/{relative}",
                    "import 'package:immich_mobile/infrastructure/repositories/x.dart';\n",
                )
                allowlist[relative] = 1
            (root / "mobile/lib/domain/a.dart").unlink()
            write(
                root,
                "mobile/scripts/domain_import_allowlist.json",
                json.dumps(allowlist) + "\n",
            )
            result = check_quality.audit_architecture(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("debt files 26 exceed ceiling 25" in issue for issue in result["issues"]))

    def test_missing_allowlist_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = architecture_repo(Path(directory))
            (root / "mobile/scripts/domain_import_allowlist.json").unlink()
            result = check_quality.audit_architecture(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("missing domain_import_allowlist" in issue for issue in result["issues"]))


class I18nTests(unittest.TestCase):
    def test_valid_fixture_passes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = i18n_repo(Path(directory))
            result = check_quality.audit_i18n(root)
            self.assertTrue(result["passed"], result)
            self.assertEqual(result["zh_Hans_translated"], 2)

    def test_unsorted_source_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = i18n_repo(Path(directory))
            write(root, "i18n/en.json", '{"b": "B", "a": "A"}\n')
            result = check_quality.audit_i18n(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("not sorted" in issue for issue in result["issues"]))

    def test_duplicate_key_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = i18n_repo(Path(directory))
            write(root, "i18n/en.json", '{"a": "A", "a": "B"}\n')
            result = check_quality.audit_i18n(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("duplicate key" in issue for issue in result["issues"]))

    def test_coverage_regression_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = i18n_repo(Path(directory))
            write(root, "i18n/zh_Hans.json", '{"a": "甲"}\n')
            result = check_quality.audit_i18n(root)
            self.assertFalse(result["passed"])
            self.assertEqual(result["zh_Hans_missing"], ["b"])
            self.assertTrue(any("below baseline" in issue for issue in result["issues"]))

    def test_empty_translation_is_not_counted(self):
        with tempfile.TemporaryDirectory() as directory:
            root = i18n_repo(Path(directory))
            write(root, "i18n/zh_Hans.json", '{"a": "甲", "b": "  "}\n')
            result = check_quality.audit_i18n(root)
            self.assertFalse(result["passed"])
            self.assertEqual(result["zh_Hans_empty"], ["b"])
            self.assertEqual(result["zh_Hans_translated"], 1)

    def test_nested_catalog_is_supported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = i18n_repo(Path(directory))
            write(root, "i18n/en.json", '{"a": "A", "b": {"c": "C"}}\n')
            write(root, "i18n/zh_Hans.json", '{"a": "甲", "b": {"c": "丙"}}\n')
            result = check_quality.audit_i18n(root)
            self.assertTrue(result["passed"], result)
            self.assertEqual(result["zh_Hans_translated"], 2)


class OpenApiTests(unittest.TestCase):
    def test_valid_fixture_passes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = openapi_repo(Path(directory))
            result = check_quality.audit_openapi(root)
            self.assertTrue(result["passed"], result)

    def test_dangling_reference_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = openapi_repo(Path(directory))
            path = root / "open-api/immich-openapi-specs.json"
            spec = json.loads(path.read_text(encoding="utf-8"))
            spec["components"]["schemas"]["Broken"] = {"$ref": "#/components/schemas/Missing"}
            path.write_text(json.dumps(spec), encoding="utf-8")
            result = check_quality.audit_openapi(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("dangling reference" in issue for issue in result["issues"]))

    def test_duplicate_operation_id_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = openapi_repo(Path(directory))
            path = root / "open-api/immich-openapi-specs.json"
            spec = json.loads(path.read_text(encoding="utf-8"))
            spec["paths"]["/other"] = {"get": {"operationId": "getOk"}}
            path.write_text(json.dumps(spec), encoding="utf-8")
            result = check_quality.audit_openapi(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("duplicate operationId" in issue for issue in result["issues"]))


class SecretTests(unittest.TestCase):
    def test_clean_fixture_passes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write(root, "mobile/lib/a.dart", "const value = 'clean';\n")
            result = check_quality.audit_secrets(root)
            self.assertTrue(result["passed"], result)

    def test_private_key_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            marker = "-----BEGIN " + "PRIVATE KEY-----"
            write(root, "mobile/lib/a.dart", f"const leaked = '{marker}';\n")
            result = check_quality.audit_secrets(root)
            self.assertFalse(result["passed"])
            self.assertTrue(any("private key material" in issue for issue in result["issues"]))


if __name__ == "__main__":
    unittest.main()
