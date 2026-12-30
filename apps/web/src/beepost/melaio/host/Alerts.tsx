// A flow's Visualize step opened big (Melaio shows it from its Beepost screen, not copied): the first of the store's
// alerts in a dialog; a step that pauses its run waits for Resume or Stop.
import { Md } from "../components/ui";
import { Dialog } from "../screens/ssh/parts";
import { useBee } from "../store/beequest";

export function Alerts() {
  const a = useBee((b) => b.alerts[0]);
  if (!a) return null;
  const close = (goOn: boolean) => useBee.getState().closeAlert(goOn);
  const text = a.text ?? (typeof a.data === "string" ? a.data : JSON.stringify(a.data, null, 2) ?? "");
  return (
    <Dialog
      wide
      title={`${a.flow} › ${a.step}`}
      sub={a.message || undefined}
      onClose={() => close(!a.pause)}
      onSubmit={() => close(true)}
      foot={
        <>
          {a.pause && <button type="button" className="btn" onClick={() => close(false)}>Stop</button>}
          <button type="submit" className="btn primary">{a.pause ? "Resume" : "Close"}</button>
        </>
      }
    >
      {a.markdown ? <Md text={text} /> : <pre className="mono">{text}</pre>}
    </Dialog>
  );
}
