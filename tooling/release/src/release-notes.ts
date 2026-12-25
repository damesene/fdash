/**
 * Draft release notes (docs/releasing.md): the section of the version in the changelog of its line, then the API
 * version and the image names. The owner reads the draft before publishing it.
 */
export interface NotesInput {
  readonly title: string;
  /** What the changelog says about the version. */
  readonly changes: string;
  readonly apiVersion: string;
  /** Image references this release publishes, `name:tag`. */
  readonly images: readonly string[];
  /** The core version a desktop release embeds (absent for a server release). */
  readonly coreVersion?: string;
}

/** Joins wrapped lines: GitHub breaks the text of a release at every line end, unlike that of a file. */
function unwrapped(text: string): string {
  return text.replace(/(?<=^(?!#).*\S)\n(?=[^\n#])(?!\s*- )\s*/gm, " ");
}

export function renderReleaseNotes(input: NotesInput): string {
  return [
    `# ${input.title}`,
    "",
    // The groups stand right below the title here, not below a version.
    unwrapped(input.changes).replace(/^### /gm, "## "),
    "",
    "## Versions and images",
    "",
    ...(input.coreVersion === undefined ? [] : [`- Embedded core: ${input.coreVersion}`]),
    `- API version: ${input.apiVersion}`,
    ...input.images.map((image) => `- \`${image}\``),
    "",
  ].join("\n");
}
