// SCR-BEEPOST-TOOL's URL, apart from the screen so Run (SCR-APIREF-ENDPOINT) links to it without loading it.
import { enc, filePath } from "../api";

/** The tool's URL, on a notebook when `file` is given. */
export const toolUrl = (ws: string, col: string, file?: string): string =>
  `/w/${enc(ws)}/c/${enc(col)}/beepost${file ? `/${filePath(file)}` : ""}`;
