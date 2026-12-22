/** English strings of the folder download module, merged into the app's dictionary while it runs. */
export const FOLDER_DOWNLOAD_STRINGS = {
  folderDownload: {
    /** "Download as…": the dialog that lists the formats (ADR-0033). */
    title: "Download {{what}} as",
    /** Two or more items in the dialog's title. */
    items: "{{count}} items",
    /** A format in the dialog: its label and the plugin that offers it. */
    format: "{{label}} ({{plugin}})",
    alwaysUse: "Always use this format",
    /** The download formats on the "File types" page. */
    formats: "Download formats",
    formatDefault: "{{extension}}, used by Download",
    failed: "The download could not start: {{message}}",
    saveFailed: "The download format could not be saved: {{message}}",
  },
  commands: {
    entry: { downloadItems: "Download folder or items", downloadAs: "Download as…" },
  },
} as const;
