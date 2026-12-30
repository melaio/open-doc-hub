// Beequest › an environment's profiles when there are many: its page shows the one in use (and a picker), a
// dialog all of them — cards folded, searched; and a select that turns into a searchable list once it's long
// (the sidebar, a flow, a step, a run with data).
import { useState } from "react";
import { thisComputer } from "../../lib/secretStore";
import { Icon } from "../../components/Icon";
import { Select } from "../../components/Select";
import type { EnvProfile } from "../../lib/beequest/model";
import type { VaultEntry } from "../../lib/types";
import { forgetVaultVars, useBee } from "../../store/beequest";
import { byKind, useVault } from "../../store/vault";
import { useApp } from "../../store/app";
import { DeleteButton, Dialog } from "../ssh/parts";
import { SecretField } from "../../components/SecretField";
import { KVTable } from "./parts";

/** Cards the dialog draws at first (Show more adds as many). */
const PAGE = 50;

const newId = () => crypto.randomUUID().slice(0, 8);

export interface Opt { v: string; label: string }

/** A select for lists that may be long: the shared Select, which gets a filter once the list is long. */
export function SearchSelect({ value, options, onChange, title, disabled, hint, className }: { value: string; options: Opt[]; onChange(v: string): void; /** the list's title */ title: string; disabled?: boolean; hint?: string; className?: string }) {
  return <Select className={className} value={value} disabled={disabled} title={hint} ariaLabel={title} onChange={onChange}
    options={options.map((o) => ({ value: o.v, label: o.label }))} />;
}

type Ops = ReturnType<typeof profileOps>;

/** What the page and the dialog do to an environment's profiles. */
function profileOps(envId: string, profiles: EnvProfile[], onChange: (ps: EnvProfile[]) => void) {
  const names = () => new Set(profiles.map((p) => p.name));
  return {
    put: (id: string, p: Partial<EnvProfile>) => onChange(profiles.map((x) => (x.id === id ? { ...x, ...p } : x))),
    /** A new profile (its id), with no variables yet. */
    add: () => {
      const taken = names();
      let n = profiles.length + 1;
      while (taken.has(`Profile ${n}`)) n++;
      const id = newId();
      onChange([...profiles, { id, name: `Profile ${n}`, vars: [] }]);
      return id;
    },
    /** A copy with its values, right after it (its id). */
    dup: (p: EnvProfile) => {
      const taken = names(), at = profiles.indexOf(p), id = newId();
      let name = `${p.name} copy`;
      for (let n = 2; taken.has(name); n++) name = `${p.name} copy ${n}`;
      onChange([...profiles.slice(0, at + 1), { ...p, id, name, vars: p.vars.map((v) => ({ ...v })) }, ...profiles.slice(at + 1)]);
      return id;
    },
    drop: (id: string) => {
      onChange(profiles.filter((p) => p.id !== id));
      if (useBee.getState().profileOf[envId] === id) useBee.getState().setProfile(envId, undefined);
    },
  };
}

const tierOf = (e: VaultEntry) => (e.scope === "team" ? "Team" : e.scope === "personal" ? "Personal" : "Local");
const loginLabel = (e: VaultEntry) => [e.name, e.user, tierOf(e)].filter(Boolean).join(" · ");

/** The Vault logins to pick from (the environment page loads the Vault list). */
function useLogins(): VaultEntry[] {
  return byKind(useVault((v) => v.list), "login");
}

/** A profile's Vault login: one credential for the browser extension and the API. */
function LoginLink({ p, o }: { p: EnvProfile; o: Ops }) {
  const logins = useLogins();
  const linked = logins.find((e) => e.id === p.login);
  const lost = !!p.login && useVault.getState().loaded && !linked;
  return (
    <div className="bq-row bq-profile-login">
      <Icon name="lock" size={12} />
      <span className="faint">Login from Vault</span>
      <SearchSelect value={linked ? linked.id : ""} title="The Vault login this profile signs in with"
        hint="Its user fills {{username}} and its password {{password}}, read from the Vault when sent. Variables below still win."
        onChange={(v) => { forgetVaultVars(); o.put(p.id, { login: v || undefined }); }}
        options={[{ v: "", label: "None — use the variables below" }, ...logins.map((e) => ({ v: e.id, label: loginLabel(e) }))]} />
      {linked && <span className="faint mono">{"{{username}} {{password}}"}</span>}
      {lost && <span className="chip sm warn" title={`The linked login was deleted, or isn't on ${thisComputer}`}>login missing</span>}
      <span className="spacer" />
      <button type="button" className="btn ghost xs" onClick={() => useApp.getState().go({ kind: "vault", section: "logins" })}>Open Vault</button>
    </div>
  );
}

/** A few of a profile's plain values, for a list row. */
const sumOf = (p: EnvProfile) =>
  p.vars.filter((v) => !v.secret && !v.off && v.value).map((v) => v.value).slice(0, 3).join(" · ")
  || (p.vars.length ? `${p.vars.length} variable${p.vars.length === 1 ? "" : "s"}` : "no variables yet");

/** A profile as a card: its name, Use, its variables. */
function ProfileCard({ envId, p, on, o, onDup }: { envId: string; p: EnvProfile; on: boolean; o: Ops; onDup?(id: string): void }) {
  const use = on
    ? <button type="button" className="btn sm ghost" onClick={() => useBee.getState().setProfile(envId, undefined)}>Stop using</button>
    : <button type="button" className="btn sm" onClick={() => useBee.getState().setProfile(envId, p.id)}>Use</button>;
  const tools = <>
    <button type="button" className="btn ghost xs icon" title="Duplicate — with its values" onClick={() => { const id = o.dup(p); onDup?.(id); }}><Icon name="copy" size={11} /></button>
    <DeleteButton what={p.name} onDelete={() => o.drop(p.id)} />
  </>;
  return (
    <div className={"bq-profile open" + (on ? " on" : "")}>
      <div className="bq-row">
        <input className="input bq-profile-name" value={p.name} spellCheck={false} onChange={(e) => o.put(p.id, { name: e.target.value })} />
        {on && <span className="chip brand">In use</span>}
        {use}
        <span className="spacer" />
        {tools}
      </div>
      <LoginLink p={p} o={o} />
      <KVTable secrets rows={p.vars} onChange={(vars) => o.put(p.id, { vars })} keyPh="username" valPh="value" />
    </div>
  );
}

/** No profile yet: a short form for the first one — a name, a username, a password — made and put in use. */
function FirstProfile({ envId, onChange }: { envId: string; onChange(ps: EnvProfile[]): void }) {
  const [name, setName] = useState("");
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const logins = useLogins();
  // A Vault login as the first profile: named after it, nothing typed here.
  const fromLogin = (loginId: string) => {
    const e = logins.find((x) => x.id === loginId);
    if (!e) return;
    const id = newId();
    forgetVaultVars();
    onChange([{ id, name: name.trim() || e.name, vars: [], login: e.id }]);
    useBee.getState().setProfile(envId, id);
  };
  const create = () => {
    const id = newId();
    const vars = [...(user ? [{ key: "username", value: user }] : []), ...(pass ? [{ key: "password", value: pass, secret: true }] : [])];
    onChange([{ id, name: name.trim() || "Profile 1", vars }]);
    useBee.getState().setProfile(envId, id);
  };
  return (
    <div className="bq-profile bq-profile-guide">
      <div className="bq-row"><Icon name="users" size={14} /><b>Add your first profile</b></div>
      <div className="hint">
        A profile is one account — admin, a customer, a test user. Requests keep <span className="mono">{"{{username}}"}</span> and <span className="mono">{"{{password}}"}</span>;
        the profile in use fills them, so switching accounts is one click (here, in the sidebar, or per flow step).
      </div>
      <div className="bq-profile-guide-f">
        <label><span className="vault-lbl">Name</span><input className="input" value={name} placeholder="Admin" spellCheck={false} onChange={(e) => setName(e.target.value)} /></label>
        <label><span className="vault-lbl">Username — {"{{username}}"}</span><input className="input mono" value={user} placeholder="admin@example.com" spellCheck={false} autoComplete="off" onChange={(e) => setUser(e.target.value)} /></label>
        <label><span className="vault-lbl">Password — {"{{password}}"}</span><SecretField what="password" value={pass} onChange={setPass} /></label>
      </div>
      <div className="bq-row">
        <button type="button" className="btn sm primary" disabled={!name.trim() && !user && !pass} onClick={create}><Icon name="plus" size={12} />Create and use</button>
        <span className="faint">More variables (a token, a tenant…) can be added after.</span>
      </div>
      {logins.length > 0 && (
        <div className="bq-row">
          <Icon name="lock" size={12} />
          <span className="faint">Or use a Vault login — the same one the browser extension fills:</span>
          <SearchSelect value="" title="A Vault login for this profile" onChange={fromLogin}
            options={[{ v: "", label: "Pick a login…" }, ...logins.map((e) => ({ v: e.id, label: loginLabel(e) }))]} />
        </div>
      )}
    </div>
  );
}

/** An environment's page, under its variables: the profile in use (edited in place) and a picker; all of them in a dialog. */
export function EnvProfiles({ envId, profiles, onChange }: { envId: string; profiles: EnvProfile[]; onChange(ps: EnvProfile[]): void }) {
  const active = useBee((b) => b.profileOf[envId]);
  const [open, setOpen] = useState<{ fresh?: string }>();
  const o = profileOps(envId, profiles, onChange);
  const cur = profiles.find((p) => p.id === active);
  if (!profiles.length) return <FirstProfile envId={envId} onChange={onChange} />;
  return (
    <div className="bq-profiles">
      <div className="bq-row">
        <SearchSelect className="bq-profiles-pick" value={cur?.id ?? ""} title="The profile in use" onChange={(v) => useBee.getState().setProfile(envId, v || undefined)}
          options={[{ v: "", label: "No profile in use" }, ...profiles.map((p) => ({ v: p.id, label: p.name }))]} />
        <span className="spacer" />
        <button type="button" className="btn sm ghost" onClick={() => setOpen({})}><Icon name="users" size={12} />All profiles ({profiles.length})</button>
        <button type="button" className="btn sm" onClick={() => setOpen({ fresh: o.add() })}><Icon name="plus" size={12} />Add profile</button>
      </div>
      {cur
        ? <ProfileCard envId={envId} p={cur} on o={o} onDup={(fresh) => setOpen({ fresh })} />
        : <div className="hint">No profile in use — pick one above, or see them all.</div>}
      {open && <ProfilesDialog envId={envId} profiles={profiles} onChange={onChange} fresh={open.fresh} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

/** All of an environment's profiles, master–detail: a searched list on the left (by name and plain values), the
 *  selected one's card on the right — picking another never moves anything. */
function ProfilesDialog({ envId, profiles, onChange, fresh: fresh0, onClose }: { envId: string; profiles: EnvProfile[]; onChange(ps: EnvProfile[]): void; fresh?: string; onClose(): void }) {
  const active = useBee((b) => b.profileOf[envId]);
  const [q, setQ] = useState("");
  const [max, setMax] = useState(PAGE);
  const [fresh, setFresh] = useState(fresh0);
  const [sel, setSel] = useState(() => fresh0 ?? active);
  const o = profileOps(envId, profiles, onChange);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = words.length ? profiles.filter((p) => {
    const h = [p.name, ...p.vars.filter((v) => !v.secret).map((v) => v.value ?? "")].join(" ").toLowerCase();
    return words.every((w) => h.includes(w));
  }) : profiles;
  // The one just added first, then the one in use, then the rest as they are.
  const rank = (p: EnvProfile) => (p.id === fresh ? 0 : p.id === active ? 1 : 2);
  const rows = [...list].sort((a, b) => rank(a) - rank(b)).slice(0, max);
  // The selected one stays on the right even when the search hides it; gone (deleted) → the first row.
  const cur = profiles.find((p) => p.id === sel) ?? rows[0];
  const opened = (id: string) => { setQ(""); setFresh(id); setSel(id); };
  return (
    <Dialog plain wide className="bq-profiles-dlg" title={`Profiles (${profiles.length})`} onClose={onClose} foot={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      <div className="bq-profiles-md">
        <div className="bq-profiles-side">
          <input className="input" autoFocus value={q} placeholder="Search — name, values…" title="Searches names and values (not secrets)" spellCheck={false} onChange={(e) => { setQ(e.target.value); setMax(PAGE); }} />
          <div className="bq-row">
            <button type="button" className="btn sm" onClick={() => opened(o.add())}><Icon name="plus" size={12} />Add profile</button>
            <span className="spacer" />
            {words.length > 0 && <span className="faint">{list.length} of {profiles.length}</span>}
          </div>
          <div className="bq-profiles-list" role="listbox" aria-label="Profiles">
            {rows.map((p) => (
              <button key={p.id} type="button" role="option" aria-selected={p.id === cur?.id} className={"bq-profiles-row" + (p.id === cur?.id ? " sel" : "")} onClick={() => setSel(p.id)}>
                <span className="bq-profiles-row-h">
                  <span className="bq-profile-t ellipsis" title={p.name}>{p.name || "(no name)"}</span>
                  {p.id === active && <span className="chip sm brand">In use</span>}
                </span>
                <span className="faint mono ellipsis bq-profile-sum">{sumOf(p)}</span>
              </button>
            ))}
            {list.length > rows.length && (
              <button type="button" className="btn sm ghost" title={`${list.length - rows.length} not shown — search to narrow`} onClick={() => setMax((m) => m + PAGE)}>Show {Math.min(PAGE, list.length - rows.length)} more</button>
            )}
            {!list.length && <div className="hint">{profiles.length ? "No profile matches." : "None yet."}</div>}
          </div>
        </div>
        <div className="bq-profiles-detail">
          {cur
            ? <ProfileCard key={cur.id} envId={envId} p={cur} on={cur.id === active} o={o} onDup={opened} />
            : <div className="hint">Pick a profile on the left, or add one.</div>}
        </div>
      </div>
    </Dialog>
  );
}
