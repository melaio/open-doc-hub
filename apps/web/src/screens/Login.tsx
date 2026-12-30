// SCR-AUTH-LOGIN — sign in with a local account (API-AUTH-LOGIN; US-H1.6/AC1)
import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { MelaioLogo } from "../MelaioLogo";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { messageOf } from "../util";

export function Login() {
  const { user, signIn } = useSession();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={(location.state as { from?: string } | null)?.from ?? "/"} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <Screen id="SCR-AUTH-LOGIN" className="login-page">
      <div className="login-glow" aria-hidden="true" />
      <form className="card login" onSubmit={submit} aria-busy={busy}>
        <div className="login-brand">
          <MelaioLogo className="login-brand-logo" />
          <span className="login-brand-name">Open Doc Hub</span>
        </div>
        <div className="login-head">
          <h1>Sign in</h1>
          <p className="login-sub">Your team's API docs and collections</p>
        </div>
        <label className="login-field">
          <span>Email</span>
          <input type="email" autoComplete="username" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="login-field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" placeholder="Enter your password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary full login-submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="login-note">No account? Ask your org admin to invite you.</p>
      </form>
    </Screen>
  );
}
