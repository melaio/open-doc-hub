// SCR-IMAGE-PREVIEW — a page's image on its own, over the page: as large as the window allows. A click anywhere, the
// close button or Esc closes it, and focus goes back to the image. Calls no endpoint: it shows the image already loaded.
import { createContext, useContext, useEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { XIcon } from "../Icon";
import { Screen } from "../Screen";

/** True inside a link, where a click on the image follows the link. */
export const InLink = createContext(false);

/** A vector image stays sharp at any size, so its preview fills the window; a bitmap stops at its own size. */
const isVector = (src?: string): boolean => /\.svg(?:[?#]|$)/i.test(src ?? "");

function ImagePreview({ src, alt, onClose }: { src?: string; alt: string; onClose(): void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "Tab") e.preventDefault(); // the close button is the only control: focus stays on it
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <Screen id="SCR-IMAGE-PREVIEW">
      {/* The close button's click reaches this handler too. */}
      <div className="img-view" role="dialog" aria-modal="true" aria-label={alt || "Image"} onClick={onClose}>
        <img className={isVector(src) ? "vector" : undefined} src={src} alt={alt} />
        <button type="button" className="img-view-close" aria-label="Close image" autoFocus><XIcon /></button>
      </div>
    </Screen>,
    document.body,
  );
}

export function ZoomImage({ src, alt = "", ...rest }: ComponentProps<"img">) {
  const inLink = useContext(InLink);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const image = <img src={src} alt={alt} {...rest} />;
  if (inLink) return image;

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <>
      <button ref={trigger} type="button" className="img-zoom" aria-label={alt ? `View image: ${alt}` : "View image"} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {image}
      </button>
      {open && <ImagePreview src={src} alt={alt} onClose={close} />}
    </>
  );
}
