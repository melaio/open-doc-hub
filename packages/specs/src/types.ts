// US-H11.1 — the shapes a reader returns: one spec, one story (or slice, bug, task), one problem.

export interface Problem {
  file: string; // empty for a problem between stories, such as a dependency cycle
  reason: string;
}

export interface AC {
  id: string;
  text: string;
  done: boolean;
  uc?: string; // for a slice, the use case the criterion's words come from
}

export interface Spec {
  path: string; // the folder, from the repository's root
  file: string; // its spec.md, or a README.md with a frontmatter; empty without one
  id: string;
  title: string;
  status: string;
  goal: string; // the first paragraph
  design: string; // its design.md, empty without one
  archived: boolean;
}

export interface Story {
  id: string;
  title: string;
  path: string;
  folder: string; // the Path of its spec
  kind: string; // slice, bug or task; empty for a user story
  status: string;
  fr: string;
  persona: string;
  priority: string;
  note: string;
  after: string[];
  ac: AC[];
  acDone: number;
  report: string; // its reports/<id>.md, empty without one
  archived: boolean;
}

export interface SpecSet {
  commit: string;
  specs: Spec[];
  stories: Story[];
  problems: Problem[];
}

/** Runs git in one repository and gives its stdout as text; rejects when git fails, as the hub's `runGit` does. */
export type GitRunner = (args: string[]) => Promise<string>;
