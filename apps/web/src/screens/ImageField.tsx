// US-H10.3: an uploaded image of a brand form (SCR-WORKSPACE-SETTINGS, SCR-ADMIN-BRANDING): the file input, its preview and
// Remove. The image is kept as a data URL; the hub checks its type and size again.
import { messageOf } from "../util";

export const MAX_IMAGE_BYTES = 100 * 1024;

const KINDS = {
  Logo: { formats: "PNG, JPEG, WebP or SVG", accept: "image/png,image/jpeg,image/webp,image/svg+xml" },
  Favicon: { formats: "PNG, SVG, ICO, WebP or JPEG, square", accept: ".ico,image/x-icon,image/vnd.microsoft.icon,image/png,image/jpeg,image/webp,image/svg+xml" },
} as const;

function dataUrlOf(file: File): Promise<string> {
  // Some systems give an .ico file no type, and the data URL would then name none.
  const image = /\.ico$/i.test(file.name) ? new Blob([file], { type: "image/x-icon" }) : file;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("could not read the file"));
    reader.readAsDataURL(image);
  });
}

export function ImageField({ kind, value, onChange, onError }: {
  kind: keyof typeof KINDS;
  /** The image's URL; empty for none. */
  value: string;
  onChange(value: string): void;
  /** Called with undefined when another file is picked. */
  onError(message: string | undefined): void;
}) {
  const { formats, accept } = KINDS[kind];
  const name = kind.toLowerCase();

  async function pick(file: File) {
    onError(undefined);
    if (file.size > MAX_IMAGE_BYTES) {
      onError(`The ${name} must be 100 KB at most.`);
      return;
    }
    try {
      onChange(await dataUrlOf(file));
    } catch (e) {
      onError(messageOf(e));
    }
  }

  return (
    <>
      <label>
        <span>{kind} ({formats}, 100 KB at most)</span>
        <input type="file" aria-label={`${kind} file`} accept={accept} onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); }} />
      </label>
      {value && (
        <span className="logo-preview-box">
          <img className="logo-img" src={value} alt={`${kind} preview`} />
          <button type="button" className="btn small ghost" onClick={() => onChange("")}>Remove {name}</button>
        </span>
      )}
    </>
  );
}
