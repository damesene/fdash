/** Where an item lives on disk: its real (resolved, checked) parent directory and its own name. */
export interface Location {
  readonly dir: Buffer;
  readonly name: Buffer;
  readonly full: Buffer;
}
