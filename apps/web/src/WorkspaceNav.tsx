// The side bar of SCR-COLLECTION-IMPORT-OPENAPI: the way back to the docs, the API sources (collections) whose OpenAPI
// document an editor imports or re-syncs (an editor adds one, API-COLLECTION-CREATE) and SCR-MANAGE-SHELL's members and
// environments. The hub is a docs site: no screen lists a collection's notebooks.
import { useState, type FormEvent } from "react";
import { NavLink } from "react-router-dom";
import * as api from "./api";
import { ArrowLeftIcon, CodeIcon, GridIcon, KeyIcon, PlusIcon, UsersIcon } from "./Icon";
import { messageOf } from "./util";

/** Adds an API source (API-COLLECTION-CREATE), for editors: here and on SCR-MANAGE-SOURCES. */
export function ApiSourceForm({ ws, onCreated }: { ws: string; onCreated(): void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createCollection(ws, name.trim());
      setName("");
      setError(undefined);
      onCreated();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  return (
    <>
      <form className="side-form" onSubmit={create}>
        <input aria-label="New API source name" placeholder="new API source" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn icon-btn" disabled={!name.trim()} title="Create the API source" aria-label="Create the API source"><PlusIcon /></button>
      </form>
      {error && <p className="error small">{error}</p>}
    </>
  );
}

export function WorkspaceNav({ ws, collections, canEdit, onCreated }: { ws: string; collections: api.Collection[]; canEdit: boolean; onCreated(): void }) {
  return (
    <nav aria-label="Workspace">
      <NavLink to={`/w/${api.enc(ws)}/guides`}><ArrowLeftIcon />Back to docs</NavLink>
      <h3>API sources</h3>
      {collections.map((c) => (
        <NavLink key={c.name} to={`/w/${api.enc(ws)}/c/${api.enc(c.name)}/openapi`} title="Import or re-sync its OpenAPI document"><CodeIcon />{c.name}</NavLink>
      ))}
      {canEdit && <ApiSourceForm ws={ws} onCreated={onCreated} />}
      <h3>Workspace</h3>
      <NavLink to={`/w/${api.enc(ws)}/manage/members`}><UsersIcon />Members</NavLink>
      {/* US-H3.5: SCR-WORKSPACE-ENV, for every member */}
      <NavLink to={`/w/${api.enc(ws)}/manage/env`}><KeyIcon />Environments</NavLink>
      <NavLink to="/" end><GridIcon />All workspaces</NavLink>
    </nav>
  );
}
