import { memo } from "react";
import { LOGO_PATH } from "./logo-path";
// Stroke icons (24×24, 1.75px), Lucide-style paths drawn inline.
const P: Record<string, string> = {
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  folderOpen: "M3 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1M3 7v10a2 2 0 0 0 2 2h12.5a2 2 0 0 0 1.9-1.4L21.8 11a1 1 0 0 0-1-1.3H8.3a2 2 0 0 0-1.9 1.4L3 19",
  file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5",
  branch: "M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9",
  merge: "M18 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21V9a9 9 0 0 0 9 9h0",
  mr: "M18 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9v12M13 6h3a2 2 0 0 1 2 2v7",
  commit: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM3 12h5M16 12h5",
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  inbox: "M22 12h-6l-2 3h-4l-2-3H2M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 3l18 18", // values blurred until viewed
  bolt: "M13 2 3 14h9l-1 8 10-12h-9l1-8z", // hot reload (Watch)
  bpMute: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM4 4l16 16", // breakpoints muted
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  activity: "M22 12h-4l-3 9L9 3l-3 9H2",
  pause: "M8 5v14M16 5v14",
  play: "M7 4l13 8-13 8z",
  stop: "M6 6h12v12H6z",
  cpu: "M6 6h12v12H6zM9 9h6v6H9zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4",
  box: "M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8",
  plug: "M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
  help: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.2 9a3 3 0 0 1 5.8 1c0 2-3 2.4-3 4M12 17h.01",
  terminal: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM6.5 9.5l3 2.5-3 2.5M12 15h5",
  lock: "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM7 11V7a5 5 0 0 1 10 0v4",
  note: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4", // secure note
  card: "M3 5h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM2 11h20M6 15h4", // payment card
  idcard: "M3 5h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM8.5 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM4.8 17c.7-1.6 2.1-2.4 3.7-2.4s3 .8 3.7 2.4M15 10h5M15 14h3", // identity
  server: "M4 3h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM4 13h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2zM6 7h.01M6 17h.01",
  maximize: "M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7",
  minimize: "M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7",
  eraser: "M7 21h10M5.5 13.5l6-6a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L12 19H8l-2.5-2.5a2 2 0 0 1 0-3z",
  pen: "M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z", // Beesketch
  diagram: "M4 4h6v6H4zM14 14h6v6h-6zM10 7h4a3 3 0 0 1 3 3v4", // D2 board
  x: "M18 6 6 18M6 6l12 12",
  chevR: "m9 18 6-6-6-6",
  chevD: "m6 9 6 6 6-6",
  chevU: "m18 15-6-6-6 6",
  chevL: "m15 18-6-6 6-6",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l4 2",
  message: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  check: "M20 6 9 17l-5-5",
  checkCircle: "M22 11.1V12a10 10 0 1 1-5.9-9.1M22 4 12 14l-3-3",
  alert: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  external: "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
  copy: "M20 9h-9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
  refresh: "M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5",
  discard: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  key: "M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  monitor: "M20 3H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM8 21h8M12 17v4",
  route: "M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 15V9a4 4 0 0 1 4-4h6M18 9v6a4 4 0 0 1-4 4H8",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  columns: "M12 3v18M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
  rows: "M3 12h18M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
  grid: "M12 3v18M3 12h18M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
  diff: "M12 3v14M5 10h14M5 21h14",
  send: "m22 2-7 20-4-9-9-4zM22 2 11 13",
  trash: "M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  command: "M18 3a3 3 0 0 0-3 3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 0 0 0-6z",
  cloud: "M18 10h-1.3A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z",
  laptop: "M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.3 2.6a1 1 0 0 1-.9 1.4H3.6a1 1 0 0 1-.9-1.4L4 16",
  tag: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8zM7 7h.01",
  git: "M21.6 11.1 12.9 2.4a1.4 1.4 0 0 0-1.8 0L9.2 4.2l2.3 2.3a1.6 1.6 0 0 1 2 2l2.2 2.2a1.6 1.6 0 1 1-1 1l-2-2v5.3a1.6 1.6 0 1 1-1.4-.1V9.5a1.6 1.6 0 0 1-.9-2.1L8.2 5.1 2.4 11.1a1.4 1.4 0 0 0 0 1.8l8.7 8.7a1.4 1.4 0 0 0 1.8 0l8.7-8.7a1.4 1.4 0 0 0 0-1.8z",
  database: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  cache: "M11 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM3 6v12c0 1.7 3.6 3 8 3M19 6v4M3 12c0 1.7 3.6 3 8 3M18 12l-3 4.5h4L16 21", // the prompt cache (the chat's cache chip)
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  gauge: "M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0", // a scan check: performance
  bulb: "M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z", // a scan check: idea & approach
  ruler: "M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.4 2.4 0 0 1 0-3.4l2.6-2.6a2.4 2.4 0 0 1 3.4 0zM14.5 12.5l2-2M11.5 9.5l2-2M8.5 6.5l2-2M17.5 15.5l2-2", // a scan check: conventions
  phone: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2",
  layout: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM3 9h18M9 21V9",
  palette: "M12 3a9 9 0 1 0 0 18c1.2 0 2-.8 2-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8zM7.5 11h.01M10.5 7h.01M15.5 7.5h.01",
  compass: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z",
  book: "M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20M9 7h7M9 11h5",
  clipboard: "M9 4h6v3H9zM9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 12h6M9 16h4",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  panelLeft: "M4 4h16v16H4zM9 4v16",
  panelRight: "M4 4h16v16H4zM15 4v16",
  sparkle: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z",
  ai: "M10 5l1.9 5.1L17 12l-5.1 1.9L10 19l-1.9-5.1L3 12l5.1-1.9zM19 3v4M17 5h4",
  paperclip: "m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48",
  image: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21",
  at: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9",
  filter: "M3 5h18l-7 8.5V19l-4 2v-7.5z",
  sliders: "M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4", // conversation filter
  sort: "m21 16-4 4-4-4M17 20V4M3 8l4-4 4 4M7 4v16", // conversation history order
  pin: "M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z", // pinned conversation
  // Debugger
  bug: "M8 2l1.9 1.9M14.1 3.9 16 2M9 7.1v-1a3 3 0 1 1 6 0v1M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6zM12 20v-9M6.5 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M21 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4",
  debugContinue: "M5 4v16M9 4l11 8-11 8z",
  stepOver: "M4 14a8 8 0 0 1 15-5M19 4v5h-5M10.5 19.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
  stepInto: "M12 3v10M8 9l4 4 4-4M10.5 19.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
  stepOut: "M12 14V3M8 7l4-4 4 4M10.5 19.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
  dot: "M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0",
  more: "M5 12h.01M12 12h.01M19 12h.01", // ⋯
  code: "M16 18l6-6-6-6M8 6l-6 6 6 6", // snippets
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
  record: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", // recordings
  // Beequest's flow steps, one each
  nodeRequest: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20",
  nodeTransform: "M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5",
  nodeBranch: "M16 3h5v5M8 3H3v5M12 22v-8.3a4 4 0 0 0-1.17-2.87L3 3M15 9l6-6",
  nodeWait: "M5 22h14M5 2h14M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2",
  nodeSignin: "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3",
  nodeViz: "M3 3v18h18M7 16l4-4 3 3 5-6",
  nodeOtp: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM12 18h.01M9 7h.01M12 7h.01M15 7h.01M9 11h.01M12 11h.01M15 11h.01",
  hand: "M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v7M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2a8 8 0 0 1-8-8v-1a2 2 0 1 1 4 0",
  square: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
  circle: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
  arrowUpRight: "M7 17 17 7M7 7h10v10",
  highlighter: "m9 11-6 6v3h9l3-3M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4z",
  droplet: "M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5S5 13 5 15a7 7 0 0 0 7 7z",
  type: "M4 7V4h16v3M9 20h6M12 4v16", // text tool
  translate: "M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6",
  quote: "M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1zM15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z",
  bold: "M6 4h8a4 4 0 0 1 0 8H6zM6 12h9a4 4 0 0 1 0 8H6z",
  italic: "M19 4h-9M14 20H5M15 4 9 20",
  strike: "M16 4H9a3 3 0 0 0-2.8 4M14 12a4 4 0 0 1 0 8H6M4 12h16",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  listNumber: "M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1",
  listTodo: "M3 5h6v6H3zM3 17l2 2 4-4M13 6h8M13 12h8M13 18h8",
  redo: "m15 14 5-5-5-5M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13",
  crop: "M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14",
  rotate: "M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6",
  flipH: "M12 3v18M8 7 3 12l5 5V7zM16 7l5 5-5 5V7z",
  // Melaio's tools (launcher, dock, tool tabs, artifact cards): drawn for Melaio rather than stock glyphs, on one
  // language: the hive's hexagon as the mark, chamfered corners for windows, square joins elsewhere.
  toolBeepost: "M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9zM8 10h7.5M13.5 8l2 2-2 2M16 14H8.5M10.5 12l-2 2 2 2", // request out, response back
  toolVault: "M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9zM12 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12 13v3.5", // a locked cell
  toolDatabase: "M12 3l8 4-8 4-8-4zM4 7v10l8 4 8-4V7M4 12l8 4 8-4", // isometric layers
  toolTerminal: "M3 5h15l3 3v11H3zM7 10l3 2.5L7 15M12.5 15H17",
  toolLogs: "M3 5h15l3 3v11H3zM7 10l3 2.5L7 15M16 14.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z", // a recorded shell
  toolFile: "M5 3h9l5 5v13H5zM14 3v5h5M12 12.5l2.2 1.25v2.5L12 17.5l-2.2-1.25v-2.5z",
  toolPages: "M2 4h7l3 3 3-3h7v14h-7l-3 3-3-3H2zM12 7v14",
  toolNotes: "M4 4h16v10l-6 6H4zM14 20v-6h6M8 9h8M8 13h3",
  toolSketch: "M15 4.5l3 3-9 9-4 1 1-4zM13 6.5l3 3M11 20c1.5-1 3-1 4 0s2.5 1 4 0",
  toolDiagram: "M12 2.5l3.5 2v4L12 10.5l-3.5-2v-4zM3 15h6v6H3zM15 15h6v6h-6zM12 10.5V13M6 15v-2h12v2",
  toolDesign: "M3 4h18v9M3 4v14h9M3 8h18M8 8v10M14 13l7 2.8-3 1.2-1.2 3z",
  toolMarket: "M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2M12 12l2.2 1.25v2.5L12 17l-2.2-1.25v-2.5z",
  toolHive: "M8.54 6 12 8v4l-3.46 2-3.46-2V8zM15.46 6 18.92 8v4l-3.46 2L12 12V8zM12 12l3.46 2v4L12 20l-3.46-2v-4z",
  toolProducts: "M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5zM3.8 7.25 12 12l8.2-4.75M12 12v9.5",
  toolHistory: "M12 4a8 8 0 1 1-4.5 14.6L4 20l1.4-3.5A8 8 0 0 1 12 4zM12 8v4l2.5 1.5",
  toolGraph: "M12 9l2.6 1.5v3L12 15l-2.6-1.5v-3zM5 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM19 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM19 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6.4 6.4l3 4.1M17.6 6.4l-3 4.1M6.4 17.6l3-4.1M17.6 17.6l-3-4.1",
  toolSSH: "M3 4h18v6H3zM3 14h18v6H3zM6 6l1.5 1L6 8M6 16l1.5 1L6 18M10 8h3M10 18h3",
  toolProcs: "M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9zM5 12h2.5l2-3.5 3 7 2-3.5H19",
  toolNet: "M6 3.5l2.2 1.25v2.5L6 8.5 3.8 7.25v-2.5zM18 15.5l2.2 1.25v2.5L18 20.5l-2.2-1.25v-2.5zM8.2 6h5.3a3.5 3.5 0 0 1 0 7h-3a2.5 2.5 0 0 0 0 5h5.3",
  toolExplain: "M3 3v18h18M7 7h11M7 11h6M7 15h9",
  toolUsage: "M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9zM9 15v-2.5M12 15V9M15 15v-4.5",
};

// The P95 vault kinds' icon keys (US-P95.1.1/AC5): the drawings above, under the names VAULT_KIND_INFO uses.
P["credit-card"] = P.card;
P.identity = P.idcard;
P.api = P.code;
P.document = P.file;

/** The tools' glyphs: "melaio" (the tool* drawings above) or "stock" (the earlier generic glyphs, kept as a
 *  one-line switch back). Independent of the tile style (TOOL_TILE in layout/Shell.tsx). */
const TOOL_GLYPHS = "melaio" as "melaio" | "stock";
if (TOOL_GLYPHS === "stock") {
  Object.assign(P, {
    toolBeepost: P.send, toolVault: P.lock, toolDatabase: P.database, toolTerminal: P.terminal, toolLogs: P.record,
    toolFile: P.file, toolPages: P.book, toolNotes: P.clipboard, toolSketch: P.pen, toolDiagram: P.diagram,
    toolDesign: P.layout, toolMarket: P.plug, toolHive: P.cpu, toolProducts: P.box, toolHistory: P.history,
    toolGraph: P.git, toolSSH: P.server, toolProcs: P.activity, toolNet: P.route, toolExplain: P.chart, toolUsage: P.chart,
  });
}

/** An icon's path, for plain-DOM places (menus). */
export const iconPath = (name: string) => P[name] ?? P.file;

// Memoized: hundreds are on screen, and their props rarely change.
export const Icon = memo(function Icon({ name, size = 15, stroke = 1.75, className, style }: { name: keyof typeof P | string; size?: number; stroke?: number; className?: string; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" className={className ? "i " + className : "i"} style={{ flex: "none", "--i": size, ...style } as React.CSSProperties} aria-hidden>
      <path d={P[name] ?? P.file} />
    </svg>
  );
});

/** Melaio mark: the beetool.dev favicon, in the brand color (or the color it's given). */
export function Logo({ size = 52, color = "var(--brand)" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden style={{ color }}>
      <path d={LOGO_PATH} fill="currentColor" />
    </svg>
  );
}
