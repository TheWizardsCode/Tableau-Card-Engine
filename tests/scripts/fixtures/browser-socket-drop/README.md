# Browser socket drop — recorded stage output (verbatim)

`stdout.txt` and `stderr.txt` are byte-for-byte copies of a real failing
full-suite browser stage. They are the regression evidence for the third
recovery shape in `scripts/vitest-run-with-retry.ts` (Vitest 4's **aborted
unhandled-error** summary: `Test Files   (N)` with an empty passed count plus
`Errors N error`), recorded while fixing **RISE-0MX4QPZJN0053X0S** ("Full-suite
browser project drops its browser socket on concurrent dev-push gates").

| Field | Value |
| --- | --- |
| Source cache entry | `.worklog/cache/3945fcc58062dc3202d9b2b5ec423fc2/` |
| Source work tree | `wl-RISE-0MX4JCQJO0000ZM6-pin-face-off-badge-and-hit-attribution-r` (in `tce-the-rising`) |
| Would-be-commit tree | `082912b6f9ad59e0bed90f2cbcc810be5f1fd564` |
| Command | `npx vitest run --project browser tests/the-rising/the-rising-interaction.browser.test.ts tests/the-rising/the-rising-smoke.browser.test.ts` |
| Stage outcome | exit 1, 9.91 s, `Test Files   (2)` / `Tests  1 passed (237)` / `Errors  1 error` |
| SHA-256 (`stdout.txt`) | `b0c7791a5a7d699372326062e2c07de71f95f07ffa505f52991ac899f8afc6fc` |
| SHA-256 (`stderr.txt`) | `797286672e07c5d42777e096de6d619ebe04c05481fd009b88eec476db935896` |

`tests/scripts/vitest-run-with-retry.test.ts` reads these two files (never a
re-synthesised shape) and joins them the way the gate captures a stage
(`stdout` + `stderr`). The pair pins, in the repository that owns the matcher,
that the aborted shape is recovered by `shouldRetryOnce` /
`shouldAcceptBothAttempts` — and that the masking guard still refuses a run
carrying a genuine assertion error.

The same bytes are pinned from the consuming repository's side
(`tce-the-rising` `tests/infra/fixtures/browser-socket-drop/` and
`tests/infra/vitest-retry-runner-shape.test.ts`); this copy exists so a
regression in `ABORTED_FILE_SUMMARY_RE` / `UNHANDLED_ERROR_SUMMARY_RE` fails in
core first.

Do **not** "tidy" these files. They are the regression's ground truth: the drop
is a **transport** close, not a port collision — Vitest had already
incremented the browser API port (`63315 → 63316 → 63317`) before the socket
closed 9.9 s into the run. The teardown `[birpc] rpc is closed` complaint is a
`Caused by:` line inside the same error block, so attribution sees one block.
