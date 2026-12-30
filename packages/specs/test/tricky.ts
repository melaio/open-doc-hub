// What melaio-one's own specs/ does not have: slices, designs, refs, and files written in unusual ways (from the tests
// of melaio-spec-server's specparse).
export const TRICKY: Record<string, string> = {
  "docs/domain/UC-001-pay.md": "---\nid: UC-001\nname: Pay\n---\n## Main flow\n1. Pays.\n## Alternative flows\n2a. Cash.\n" +
    "## Exceptions\nE1. Expired.\n```\nE7. In a fence.\n```\n## Business rules\n- **RULE-01** Lives 15 minutes.\n## Acceptance criteria\n" +
    "- **AC1** (main) Shows as paid.\n- **AC2** Old words.\n- **AC2** (proposed) (E1, RULE-01) New words.\n- **AC3** (optional) Kept.\n- **AC3** Second.\n",
  "design/app.bee.json": '{"rev":1,"frames":[{"id":"f1","name":"Home"}]}',
  "design/bad.bee.json": '{"frames":',
  "specs/README.md": "# Only words\n",
  "specs/P1-a/README.md": "---\nid: ignored\n---\n",
  "specs/P1-a/spec.md": "\ufeff---\r\nid: P1 # the first\r\nstatus: Draft\r\nsatisfied_by: [review, done, nope]\r\n---\r\n# From the heading\r\n\r\n> quote\r\n\r\nTwo\r\nlines.\r\n",
  "specs/P1-a/P1.1-pay.md": "---\nid: P1.1\nkind: Slice\nslice: [UC-001:main, UC-001:2a, UC-001:E1, UC-001:RULE-01, UC-001:E7, UC-009, UC-001]\nstatus: doing\n---\n" +
    "- [x] UC-001/AC1\n- [ ] **UC-001/AC2**\n- [ ] UC-001/AC3\n- [ ] UC-001/AC8\n- [ ] UC-009/AC1\n- [ ] **AC1** not a slice's.\n## Tasks\n- [ ] UC-001/AC1\n",
  "specs/P1-a/P1.2-fix.md": "---\nid: P1.2\ntitle: \"Fix: \\\"it\\\"\"\nkind: bug\nafter:\n  - P1.1\n  - 'US-P3.1'\n---\n- [X] `AC1`: Fixed.\n",
  "specs/P1-a/P1.3-note.md": "Just a document.\n",
  "specs/P1-a/US-P1.10.md": "---\nid: US-P1.10\nafter: [US-P1.9, 'US-P3.1', US-P3.2]\ndesign: [app/f1, app/f2, bad/f1, none/f1, wrong]\nrefs:\n" +
    "  - {kind: file, path: docs/a.md, quote: \"a, b}\"}\n  - {kind: file}\n  - docs/b.md\nnote: 'it''s'\nstatus: DONE\n---\n" +
    "* [x] AC1 Bare.\n- [ ] **AC2-b** Odd id.\n```\n## Tasks\n```\n- [ ] AC3 After a fence.\n## Tasks\n- [x] AC4 A step.\n# End\n- [x] AC5 Counts.\n" +
    "[a](spec.md#x) [b](./) [c](../P1-a) [d](../../../x) [e](/abs) [f](https://x.y) [g](nope.md?q) ![h](i.png) [i](mailto:a@b.c) [j](#top)\n",
  "specs/P1-a/US-P1.9.md": "---\nid: US-P1.9\n  indented: no\nfr:\npriority: [M, S]\n---\n# Nine\n",
  "specs/P1-a/US-P1.11.md": "---\nid: US-P1.11\nnever closed\n",
  "specs/P1-a/us-p1.12.MD": "---\nid: US-P1.12\n----\nstatus: built\n---\n",
  "specs/P1-a/reports/US-P1.9.md": "# Done\n",
  "specs/P1-a/reports/US-P1.99.md": "---\nid: US-P1.99\n---\n",
  "specs/P2 b/deep/c/d/e/US-P2.1.md": "---\nid: US-P2.1\n---\n",
  "specs/P2 b/deep/c/d/e/f/US-P2.md": "---\nid: US-P2.2\n---\n",
  "specs/.hidden/US-P2.3.md": "---\nid: US-P2.3\n---\n",
  "specs/_archive/P3/README.md": "---\ntitle: Old\n---\n",
  "specs/_archive/P3/US-P3.1.md": "---\nid: US-P3.1\nstatus: review\n---\n",
  "specs/_archive/P3/US-P3.2.md": "---\nid: US-P3.2\nstatus: todo\n---\n",
  "specs/_archive/P3/US-P3.3.md": "---\nid: US-P3.1\n---\n",
  "specs/P4/US-P4.1.md": "---\nid: US-P4.1\nafter: US-P4.2\n---\n",
  "specs/P4/US-P4.2.md": "---\nid: US-P4.2\nafter: US-P4.1\n---\n",
};
