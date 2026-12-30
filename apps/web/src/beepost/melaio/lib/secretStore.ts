// Where the app keeps secrets on this computer, as the user knows it: the
// macOS Keychain, the Windows Credential Manager (internal/app/secrets_*.go).

const ua = typeof navigator !== "undefined" ? navigator.platform || navigator.userAgent : "";

export const isMacOS = /Mac/.test(ua);
export const isWindowsOS = /Win/.test(ua);

/** "Keychain" / "Credential Manager": after "the" or "in the". */
export const secretStore = isMacOS ? "Keychain" : isWindowsOS ? "Credential Manager" : "secret store";

/** "macOS Keychain" / "Windows Credential Manager": the full name. */
export const secretStoreFull = isMacOS ? "macOS Keychain" : isWindowsOS ? "Windows Credential Manager" : "system secret store";

/** The app where a user deletes a saved git password by hand. */
export const credentialsApp = isMacOS ? "Keychain Access" : isWindowsOS ? "Windows Credential Manager" : "your credential helper";

/** "this Mac" / "this PC" / "this device" (an unknown platform stays neutral). */
export const thisComputer = isMacOS ? "this Mac" : isWindowsOS ? "this PC" : "this device";

/** "Mac" / "PC" / "device": after "this", "every", "your". */
export const device = isMacOS ? "Mac" : isWindowsOS ? "PC" : "device";

/** The OS's file manager: "Finder" / "File Explorer" / "your file manager". */
export const fileManager = isMacOS ? "Finder" : isWindowsOS ? "File Explorer" : "your file manager";

/** "Show in Finder" / "Show in File Explorer", for a button or a toast action. */
export const showInFileManager = `Show in ${fileManager}`;

/** The Vault's SSH keys entry: "Keychain" / "Credential Manager" / "System store". */
export const secretStoreNav = isMacOS ? "Keychain" : isWindowsOS ? "Credential Manager" : "System store";

/** The way an SSH host signs in with a saved key. */
export const keyFromStore = isMacOS ? "Key from the keychain" : "Key from the vault";
