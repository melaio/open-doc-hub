// "Was this page helpful?" at the end of a guide or API Reference page (US-H9.1/AC1, AC2): a vote is sent at once, then
// an optional comment replaces it with the same vote (API-FEEDBACK-SEND). For members; group readers don't get it.
import { useEffect, useState, type FormEvent } from "react";
import { sendFeedback, type FeedbackTarget } from "../api";
import { messageOf } from "../util";

export function PageFeedback({ ws, target }: { ws: string; target: FeedbackTarget }) {
  const [vote, setVote] = useState<boolean>();
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string>();
  const key = `${target.kind}:${target.path}`;

  // Another page: a fresh question.
  useEffect(() => {
    setVote(undefined);
    setComment("");
    setState("idle");
    setError(undefined);
  }, [key]);

  async function submit(helpful: boolean, text?: string) {
    setState("sending");
    setError(undefined);
    try {
      await sendFeedback(ws, { target, helpful, ...(text ? { comment: text } : {}) });
      setState(text ? "sent" : "idle");
    } catch (e) {
      setError(messageOf(e));
      setState("idle");
    }
  }

  function pick(helpful: boolean) {
    setVote(helpful);
    void submit(helpful);
  }

  function send(e: FormEvent) {
    e.preventDefault();
    if (vote !== undefined && comment.trim()) void submit(vote, comment.trim());
  }

  return (
    <section className="page-feedback" aria-label="Page feedback">
      {state === "sent" ? (
        <p className="muted" role="status">Thanks for your feedback.</p>
      ) : (
        <>
          <div className="inline">
            <span className="muted">Was this page helpful?</span>
            <button type="button" className="btn small" aria-label="Helpful" aria-pressed={vote === true} disabled={state === "sending"} onClick={() => pick(true)}>👍 Yes</button>
            <button type="button" className="btn small" aria-label="Not helpful" aria-pressed={vote === false} disabled={state === "sending"} onClick={() => pick(false)}>👎 No</button>
          </div>
          {vote !== undefined && (
            <form className="feedback-form" onSubmit={send}>
              <textarea
                aria-label="Feedback comment"
                placeholder={vote ? "What helped? (optional)" : "What was missing or wrong? (optional)"}
                maxLength={2000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <button className="btn small primary" disabled={!comment.trim() || state === "sending"}>Send</button>
            </form>
          )}
        </>
      )}
      {error && <p className="error small" role="alert">{error}</p>}
    </section>
  );
}
