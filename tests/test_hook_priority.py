"""Run with python -B tests/test_hook_priority.py. No live process is changed."""
import runpy
import unittest
from pathlib import Path

helper = runpy.run_path(str(Path(__file__).parents[1] / "windows-preview/hook_priority.py"))
classify = helper["classify"]
python = "& 'C:/Program Files/Python/python.exe' -B -X utf8 "
cache = 'C:/example/plugins/cache/'
atelier = python + '"' + cache + 'ddnny-private/atelier/0.5.27/hooks/turn_gate.py" track'
hookify = python + '"' + cache + 'claude-plugins-official/hookify/0.1.1/hooks/pretooluse.py"'
end = ("& 'D:/Tools/Measure-SessionEnd.ps1' -Node 'C:/node/node.exe' -Hook "
       '"' + cache + 'openai-codex/codex/1.0.6/scripts/session-lifecycle-hook.mjs"')


class Scope(unittest.TestCase):
    def test_expected_commands(self):
        for command, label in ((atelier, "atelier"), (hookify, "hookify"), (end, "end")):
            for suffix in ("", helper["EXIT_SUFFIX"]):
                self.assertEqual(classify(["pwsh", "-NoProfile", "-Command",
                                           command.replace("/", "\\") + suffix]), label)

    def test_unrelated_commands(self):
        for command in ("echo " + end, "echo unrelated", atelier + "; echo second",
                        hookify.replace("pretooluse", "unknown"), end.replace("codex/", "other/")):
            self.assertIsNone(classify(["pwsh", "-Command", command]))
        self.assertIsNone(classify(["pwsh", "-File", end]))
        self.assertIsNone(classify(["pwsh", "-Command", end, "other"]))


if __name__ == "__main__":
    unittest.main()
