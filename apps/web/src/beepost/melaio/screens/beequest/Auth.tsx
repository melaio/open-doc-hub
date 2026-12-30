// Beepost › the Auth editor (US-P20.3.1): a request's, or a collection's or folder's (in its Settings) that
// what's inside inherits. Digest and AWS SigV4 are signed by the core as it sends, and OAuth2's token is got (and
// kept in the Keychain) by it; the others are a header (or a query parameter) added before.
import { Icon } from "../../components/Icon";
import { secretStore, secretStoreFull } from "../../lib/secretStore";
import { Seg } from "../../components/ui";
import { api } from "../../lib/ipc";
import type { BeeItem } from "../../lib/types";
import { useApp } from "../../store/app";
import { authSource, type AuthType, type ReqAuth } from "../../lib/beequest/model";
import { Tip, VarInput } from "./parts";

/** The Auth tab's count: what kind it is. */
export const AUTH_LABEL: Record<AuthType, string> = { none: "", inherit: "Inherit", bearer: "Bearer", basic: "Basic", header: "Key", oauth2: "OAuth2", digest: "Digest", awsv4: "SigV4" };
const AUTH_NAME: Record<AuthType, string> = { none: "No auth", inherit: "Inherit", bearer: "Bearer token", basic: "Basic", header: "API key", oauth2: "OAuth 2.0", digest: "Digest", awsv4: "AWS SigV4" };
const KINDS: AuthType[] = ["none", "bearer", "basic", "header", "oauth2", "digest", "awsv4"];
type Field = "token" | "user" | "pass" | "header" | "value" | "accessKey" | "secretKey" | "sessionToken" | "region" | "service"
  | "tokenUrl" | "authUrl" | "redirectUrl" | "clientId" | "clientSecret" | "scopes" | "audience";
const GRANTS = [{ v: "client_credentials", label: "Client credentials" }, { v: "authorization_code", label: "Authorization code (PKCE)" }, { v: "password", label: "Password" }];
const OAUTH_TIP = `Melaio's core gets the token and keeps it in the ${secretStoreFull}, one per environment and profile. When it runs out, or the API answers 401, it gets a new one (its refresh token first) — once — and sends the request once more. Authorization code opens your browser to sign in; the sign-in comes back to Melaio on 127.0.0.1.`;
const forget = () => void api.beeForgetTokens().then(() => useApp.getState().notify("OAuth2 tokens forgotten — the next request signs in again"), (e: unknown) => useApp.getState().fail(e));

/** inherited: "Inherit" can be picked (it sits in a folder or collection) — the auth that gives, and from where. */
export function AuthEditor({ auth: a, onChange, inherited, hasAuthHeader }: { auth: ReqAuth; onChange(p: Partial<ReqAuth>): void; inherited?: { auth: ReqAuth; from?: BeeItem }; hasAuthHeader?: boolean }) {
  const field = (label: string, k: Field, placeholder: string, password?: boolean) => (
    <label className="f"><span className="vault-lbl">{label}</span><VarInput password={password} value={a[k] ?? ""} placeholder={placeholder} onChange={(v) => onChange({ [k]: v } as Partial<ReqAuth>)} /></label>
  );
  const kinds: AuthType[] = inherited || a.type === "inherit" ? ["inherit", ...KINDS] : KINDS;
  const grant = a.grant || "client_credentials", code = grant === "authorization_code";
  return (
    <div className="bq-auth">
      <Seg value={a.type} options={kinds.map((v) => ({ v, label: AUTH_NAME[v] }))} onChange={(type) => onChange({ type })} />
      {a.type === "inherit" && inherited && <div className="hint"><b>{AUTH_NAME[inherited.auth.type]}</b> · {authSource(inherited.from)}</div>}
      {a.type === "bearer" && field("Token", "token", "{{token}}")}
      {(a.type === "basic" || a.type === "digest") && <div className="bq-grid2">{field("User", "user", "{{username}}")}{field("Password", "pass", "{{password}}", true)}</div>}
      {a.type === "header" && <>
        <Seg value={a.in ?? "header"} options={[{ v: "header", label: "Header" }, { v: "query", label: "Query parameter" }]} onChange={(v) => onChange({ in: v === "query" ? "query" : undefined })} />
        <div className="bq-grid2">{a.in === "query" ? field("Parameter", "header", "api_key") : field("Header", "header", "X-Api-Key")}{field("Value", "value", "{{apiKey}}")}</div>
      </>}
      {a.type === "oauth2" && <>
        <Seg value={grant} options={GRANTS} onChange={(g) => onChange({ grant: g })} />
        {code && field("Authorization URL", "authUrl", "https://auth.example.com/authorize")}
        {field("Token URL", "tokenUrl", "https://auth.example.com/oauth/token")}
        <div className="bq-grid2">{field("Client ID", "clientId", "{{clientId}}")}{field(code ? "Client secret (none for a public client)" : "Client secret", "clientSecret", "{{clientSecret}}", true)}</div>
        {grant === "password" && <div className="bq-grid2">{field("Username", "user", "{{username}}")}{field("Password", "pass", "{{password}}", true)}</div>}
        <div className="bq-grid2">{field("Scopes", "scopes", "read write")}{field("Audience (optional)", "audience", "https://api.example.com")}</div>
        {code && field("Callback URL (optional)", "redirectUrl", "http://127.0.0.1:8765/callback — unset: any free port")}
        <label className="bq-check"><input type="checkbox" checked={a.clientAuth === "body"} onChange={(e) => onChange({ clientAuth: e.target.checked ? "body" : undefined })} />Send the client ID and secret in the body, not as Basic auth</label>
        <div className="hint bq-row"><Tip text={OAUTH_TIP}>How the token is got and kept</Tip><button type="button" className="btn ghost xs" title="Drop every OAuth2 token kept: the next request signs in again" onClick={forget}>Forget tokens</button></div>
      </>}
      {a.type === "awsv4" && <>
        <div className="bq-grid2">{field("Access key", "accessKey", "{{awsAccessKey}}")}{field("Secret key", "secretKey", "{{awsSecretKey}}", true)}</div>
        <div className="bq-grid2">{field("Region", "region", "us-east-1")}{field("Service", "service", "execute-api")}</div>
        {field("Session token (optional)", "sessionToken", "{{awsSessionToken}}", true)}
      </>}
      {(a.type === "digest" || a.type === "awsv4") && <div className="hint"><Tip text={a.type === "digest" ? "Melaio's core sends the request, answers the server's 401 challenge (MD5 or SHA-256) and sends it once more." : "Melaio's core signs the request as it goes out: its headers, query and the body's SHA-256. A session token (STS) is sent as X-Amz-Security-Token."}>Signed as it's sent</Tip></div>}
      {(a.type === "bearer" || a.type === "basic" || a.type === "oauth2") && hasAuthHeader && <div className="bq-warnline"><Icon name="alert" size={12} />An Authorization header in Headers wins over this.</div>}
      {a.type !== "oauth2" && <div className="hint"><Tip text={`Keep the value in an environment as {{token}} — a Login request's script can save it there (bee.env.set("token", bee.response.json().token)), or link a Vault env set to keep secrets in the ${secretStore}.`}>Where to keep the token</Tip></div>}
    </div>
  );
}
