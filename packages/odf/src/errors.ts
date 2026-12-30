/** The folder can't be read, or the page can't be edited, by ODF version 1; the message says why. */
export class OdfError extends Error {
  override name = "OdfError";
}
