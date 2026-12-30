// The hub's side of the golden comparison: packages/format's own functions.
import { editBeepostData, editDoc, editName, envForFile, readNotebook, writeCase } from "../src/index";
import type { Impl } from "./cases";

export const hub: Impl = { readNotebook, editBeepostData, editDoc, editName, writeCase, envForFile };
