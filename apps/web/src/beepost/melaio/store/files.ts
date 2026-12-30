// Hub stand-in for Melaio's files store (melaio-one/frontend/src/store/files.ts): a local file opens in Melaio only.
import { create } from "zustand";
import { useApp } from "./app";

export const useFiles = create<{ open(path: string): void }>(() => ({
  open: (path) => useApp.getState().notify(`${path} is a file on your computer: open it in Melaio`),
}));
