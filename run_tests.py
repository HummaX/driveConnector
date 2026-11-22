#!/usr/bin/env python3
"""Cross-platform single-command test runner for driveConnector automated verification.

Runs all unit, integration, and security test suites, reporting formatted results.
Exits 0 on 100% pass, 1 on any failure or error.
"""

from pathlib import Path
import sys
import time
import unittest


def main():
    root = Path(__file__).resolve().parent
    tests_dir = root / "tests"

    print("=" * 80)
    print("driveConnector Automated Verification Test Suite")
    print(f"Working Directory: {root}")
    print(f"Tests Directory:   {tests_dir}")
    print(f"Python Runtime:    {sys.version.split()[0]} ({sys.platform})")
    print("=" * 80)

    # Ensure root and backend are in sys.path
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    backend_dir = str(root / "backend")
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)

    start_time = time.time()
    loader = unittest.TestLoader()
    suite = loader.discover(
        start_dir=str(tests_dir),
        pattern="test_*.py",
        top_level_dir=str(root),
    )

    runner = unittest.TextTestRunner(verbosity=2)
    result = runner.run(suite)
    elapsed = time.time() - start_time

    print("\n" + "=" * 80)
    print(f"Test Execution Summary: Ran {result.testsRun} tests in {elapsed:.3f}s")
    print(f"Passed:   {result.testsRun - len(result.failures) - len(result.errors) - len(result.skipped)}")
    print(f"Failures: {len(result.failures)}")
    print(f"Errors:   {len(result.errors)}")
    print(f"Skipped:  {len(result.skipped)}")
    print("=" * 80)

    if result.wasSuccessful():
        print("RESULT: ALL TESTS PASSED (100% SUCCESS)")
        sys.exit(0)
    else:
        print("RESULT: TEST SUITE FAILED")
        sys.exit(1)


if __name__ == "__main__":
    main()
