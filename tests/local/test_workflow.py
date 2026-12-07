"""Real Git acceptance tests for server-free attachments."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

TOOL = Path(__file__).resolve().parents[2] / "local/contextvault-local"


class Workflow(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="cv-local-test-")
        self.root = Path(self.temp.name).resolve()
        self.store = self.root / "context.git"
        self.folder = self.root / "project" / "context"
        self.folder.parent.mkdir()
        self.call("init", self.store)

    def tearDown(self):
        self.temp.cleanup()

    def call(self, *args, ok=True, env=None):
        result = subprocess.run([sys.executable, str(TOOL), *map(str, args)], capture_output=True, text=True, env=env)
        if ok:
            self.assertEqual(result.returncode, 0, result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0, result.stdout)
        return result

    def test_attach_save_detach_roundtrip_with_binary_deletion(self):
        self.call("attach", self.store, self.folder)
        (self.folder / "note.md").write_text("first")
        (self.folder / "old").write_text("remove")
        (self.folder / "binary").write_bytes(bytes([0, 255, 10]))
        self.call("save", self.store, self.folder, "--writers-stopped")
        self.assertTrue(self.folder.exists())
        (self.folder / "note.md").write_text("updated")
        (self.folder / "old").unlink()
        self.call("detach", self.store, self.folder, "--writers-stopped")
        self.assertFalse(self.folder.exists())
        self.call("attach", self.store, self.folder)
        self.assertEqual((self.folder / "note.md").read_text(), "updated")
        self.assertEqual((self.folder / "binary").read_bytes(), bytes([0, 255, 10]))
        self.assertFalse((self.folder / "old").exists())

    def test_legacy_commands_remain_compatible(self):
        self.call("checkout", self.store, self.folder)
        (self.folder / "note").write_text("legacy")
        # A checkout made by the originally shipped script has only path identity.
        marker = self.folder / ".git/contextvault-local.json"
        marker.write_text(json.dumps({"store": str(self.store), "folder": str(self.folder)}))
        self.call("checkin", self.store, self.folder, "--detach")
        self.assertFalse(self.folder.exists())
        self.call("checkout", self.store, self.folder)
        self.assertEqual((self.folder / "note").read_text(), "legacy")

    def test_empty_detach_and_config_relative_paths(self):
        config = self.root / "project" / "contextvault.json"
        config.write_text(json.dumps({"store": "../context.git", "folder": "context"}))
        self.call("attach", "--config", config)
        self.call("detach", "--config", config, "--writers-stopped")
        self.assertFalse(self.folder.exists())

    def test_save_and_detach_require_stopped_writers(self):
        self.call("attach", self.store, self.folder)
        (self.folder / "note").write_text("keep")
        self.call("save", self.store, self.folder, ok=False)
        self.call("detach", self.store, self.folder, ok=False)
        self.assertEqual((self.folder / "note").read_text(), "keep")

    def test_discard_does_not_publish_edits(self):
        self.call("attach", self.store, self.folder)
        (self.folder / "note").write_text("saved")
        self.call("save", self.store, self.folder, "--writers-stopped")
        (self.folder / "note").write_text("discard")
        self.call("detach", self.store, self.folder, "--writers-stopped", "--discard")
        self.call("attach", self.store, self.folder)
        self.assertEqual((self.folder / "note").read_text(), "saved")

    def test_conflict_preserves_checkout_and_rejected_bytes(self):
        self.call("attach", self.store, self.folder)
        (self.folder / "note").write_text("base")
        self.call("save", self.store, self.folder, "--writers-stopped")
        other = self.root / "other"
        self.call("attach", self.store, other)
        (other / "note").write_text("winner")
        self.call("detach", self.store, other, "--writers-stopped")
        (self.folder / "note").write_text("retain conflict")
        self.call("detach", self.store, self.folder, "--writers-stopped", ok=False)
        self.assertEqual((self.folder / "note").read_text(), "retain conflict")
        self.call("detach", self.store, self.folder, "--writers-stopped", "--discard")
        self.call("attach", self.store, self.folder)
        self.assertEqual((self.folder / "note").read_text(), "winner")

    def test_occupied_target_and_replaced_checkout_are_preserved(self):
        self.folder.mkdir()
        (self.folder / "user").write_text("preserve")
        self.call("attach", self.store, self.folder, ok=False)
        self.call("detach", self.store, self.folder, "--writers-stopped", "--discard", ok=False)
        self.assertEqual((self.folder / "user").read_text(), "preserve")

    def test_replaced_root_identity_is_rejected(self):
        self.call("attach", self.store, self.folder)
        previous = self.root / "previous"
        self.folder.rename(previous)
        self.folder.mkdir()
        import shutil
        shutil.copytree(previous / ".git", self.folder / ".git")
        (self.folder / "user").write_text("replacement")
        self.call("detach", self.store, self.folder, "--writers-stopped", "--discard", ok=False)
        self.assertEqual((self.folder / "user").read_text(), "replacement")

    def test_symlink_git_metadata_cannot_authorize_cleanup(self):
        self.call("attach", self.store, self.folder)
        elsewhere = self.root / "git-moved"
        (self.folder / ".git").rename(elsewhere)
        (self.folder / ".git").symlink_to(elsewhere, target_is_directory=True)
        self.call("detach", self.store, self.folder, "--writers-stopped", "--discard", ok=False)
        self.assertTrue(elsewhere.exists())
        self.assertTrue(self.folder.exists())

    def test_nested_repository_and_symlink_content_rejected_before_save(self):
        self.call("attach", self.store, self.folder)
        (self.folder / "nested").mkdir()
        (self.folder / "nested/.git").mkdir()
        self.call("detach", self.store, self.folder, "--writers-stopped", ok=False)
        self.assertTrue(self.folder.exists())
        (self.folder / "nested/.git").rmdir()
        target = self.root / "external"
        target.write_text("unchanged")
        (self.folder / "link").symlink_to(target)
        self.call("detach", self.store, self.folder, "--writers-stopped", ok=False)
        self.assertEqual(target.read_text(), "unchanged")

    def test_enclosing_git_environment_does_not_change_workspace_context(self):
        environment = {**os.environ, "GIT_DIR": str(self.store), "GIT_WORK_TREE": str(self.root)}
        outside = self.root / "outside"
        outside.write_text("project owned")
        self.call("attach", self.store, self.folder, env=environment)
        (self.folder / "note").write_text("context owned")
        self.call("detach", self.store, self.folder, "--writers-stopped", env=environment)
        self.assertEqual(outside.read_text(), "project owned")
        self.call("attach", self.store, self.folder)
        self.assertEqual((self.folder / "note").read_text(), "context owned")
        self.assertFalse((self.folder / "outside").exists())

    def test_hardlinks_and_overlapping_paths_are_rejected(self):
        self.call("attach", self.store, self.store / "nested", ok=False)
        self.call("attach", self.store, self.folder)
        external = self.root / "external"
        external.write_text("preserve")
        os.link(external, self.folder / "hardlink")
        self.call("detach", self.store, self.folder, "--writers-stopped", ok=False)
        self.assertEqual(external.read_text(), "preserve")


if __name__ == "__main__":
    unittest.main()
