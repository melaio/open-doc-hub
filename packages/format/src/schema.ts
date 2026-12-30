// The notebook format described for whoever writes one without Melaio, such as an AI assistant (US-H4.2/AC6): a short
// description and a JSON Schema (draft-07) of request, flow and env notebooks. It is a guide for writing: readNotebook
// (notebookSchema) stays the check, and accepts more, such as a request without a method.
import { NOTEBOOK_FORMAT, type NotebookKind } from "./notebook";

export const NOTEBOOK_DESCRIPTION = [
  "A Melaio notebook is one JSON file that holds one request, one flow or one environment (its kind).",
  "Its cells are in reading order: markdown cells are the docs, exactly one beepost cell holds the data (its variant is the notebook's kind), and a request's test cells are JavaScript run on the response.",
  "Text in a request may use {{name}}: a variable of the environment, or {{steps.<step name>.body.<field>}} for the response of an earlier step of a flow.",
  "Scripts use bee: bee.test(name, fn), bee.expect(value).toBe(other), bee.response.status, bee.response.json(), bee.vars.set(name, value), bee.env.get(name).",
  "A flow's request step names a request notebook of the same collection as repo:<its path>, e.g. repo:auth/login.json; edges give the order and must not form a loop.",
  'A secret variable of an environment is written { "key": name, "value": "", "secret": true }: its value is set in the hub, never in the file. The hub\'s read_notebook tool shows it as { name, secret: true, set }, which is not how the file holds it.',
].join("\n");

const string = { type: "string" };
const boolean = { type: "boolean" };
const ref = (name: string) => ({ $ref: `#/definitions/${name}` });
const listOf = (name: string) => ({ type: "array", items: ref(name) });

const notebook = (kind: NotebookKind) => ({
  type: "object",
  required: ["format", "version", "kind", "name", "cells"],
  properties: {
    format: { const: NOTEBOOK_FORMAT },
    version: { const: 1, description: "The format's version, not the file's" },
    kind: { const: kind },
    name: { type: "string", pattern: "\\S", description: "The title" },
    cells: {
      type: "array",
      minItems: 1,
      maxItems: 200,
      description: "Exactly one beepost cell",
      contains: { type: "object", required: ["kind"], properties: { kind: { const: "beepost" } } },
      items: {
        anyOf: [
          ref("textCell"),
          {
            type: "object",
            required: ["kind", "variant", "data"],
            properties: { kind: { const: "beepost" }, variant: { const: kind }, data: ref(kind) },
          },
        ],
      },
    },
  },
});

export const notebookJsonSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "Melaio notebook",
  oneOf: [notebook("request"), notebook("flow"), notebook("env")],
  definitions: {
    textCell: {
      type: "object",
      required: ["kind", "text"],
      properties: {
        kind: { enum: ["markdown", "test"], description: "markdown: docs; test: JavaScript on the response, in a request notebook only" },
        text: string,
      },
    },
    pair: {
      type: "object",
      required: ["key", "value"],
      properties: { key: string, value: string, off: { type: "boolean", description: "true: kept but not used" } },
    },
    request: {
      type: "object",
      required: ["method", "url"],
      properties: {
        method: { type: "string", description: "GET, POST, PUT, PATCH, DELETE…" },
        url: { type: "string", description: "e.g. {{baseUrl}}/v1/carts" },
        params: { ...listOf("pair"), description: "Added to the URL's query" },
        headers: listOf("pair"),
        body: {
          type: "object",
          required: ["mode"],
          properties: {
            mode: {
              enum: ["none", "json", "graphql", "text", "xml", "form", "multipart", "binary"],
              description: "json, text and xml send text; form sends form; multipart sends parts; binary sends file. graphql doesn't run on the hub yet",
            },
            text: { type: "string", description: "The body as text, JSON included" },
            form: listOf("pair"),
            parts: {
              type: "array",
              items: {
                allOf: [ref("pair")],
                properties: { file: { type: "boolean", description: "true: value is a file's path" }, type: { type: "string", description: "The part's content type" } },
              },
            },
            file: string,
          },
        },
        auth: {
          type: "object",
          required: ["type"],
          description: "Write a credential as a {{variable}} that is secret in the environment, never as its value",
          properties: {
            type: {
              enum: ["none", "inherit", "bearer", "basic", "header", "oauth2", "digest", "awsv4"],
              description: "bearer: token; basic: user and pass; header: an API key, its name in header and its value in value. oauth2, digest and awsv4 don't run on the hub yet",
            },
            token: string,
            user: string,
            pass: string,
            header: string,
            value: string,
            in: { enum: ["header", "query"], description: "Where the API key goes; header by default" },
          },
        },
        pre: { type: "string", description: "JavaScript run before sending: changes bee.request, sets bee.vars" },
        timeoutMs: { type: "number" },
        noRedirects: boolean,
      },
    },
    flow: {
      type: "object",
      required: ["nodes", "edges"],
      properties: {
        nodes: listOf("step"),
        edges: {
          type: "array",
          items: {
            type: "object",
            required: ["from", "to"],
            properties: {
              from: { type: "string", description: "A step's id" },
              to: { type: "string", description: "A step's id" },
              port: { type: "string", description: "From a branch step: the id of the case it leaves by, or else" },
            },
          },
        },
        profile: { type: "string", description: "The id of the environment's profile the flow uses" },
      },
    },
    step: {
      type: "object",
      required: ["id", "type", "name", "x", "y"],
      properties: {
        id: { type: "string", description: "Unique in the flow" },
        type: {
          enum: ["request", "script", "delay", "branch", "alert", "popup", "flow", "totp", "save", "loop", "extract", "assert", "crypto"],
          description: "flow, totp, save, loop, extract, assert and crypto steps don't run on the hub yet",
        },
        name: { type: "string", description: "How later steps reach it (steps.<name>): letters, digits and _" },
        x: { type: "number", description: "Its place on the canvas; 320 between steps reads well" },
        y: { type: "number" },
        ref: { type: "string", description: "request: the request notebook it sends, repo:<path in the collection>" },
        script: { type: "string", description: "script: the JavaScript it runs, what it returns goes to the next step as bee.input; request: one more script on the response" },
        when: { type: "string", description: "A JavaScript condition; false skips the step" },
        onFalse: { enum: ["go", "stop"], description: "When the condition is false: go passes over the step, stop ends the flow" },
        ms: { type: "number", description: "delay: how long" },
        cases: {
          type: "array",
          description: "branch: its ways, the first whose condition is true is taken",
          items: { type: "object", required: ["id", "label", "when"], properties: { id: string, label: string, when: { type: "string", description: "A JavaScript condition over input, last and bee.steps" } } },
        },
        profile: { type: "string", description: "request: the id of the environment's profile this step uses" },
        onHttpError: { const: "stop", description: "request: a 4xx or 5xx answer ends the flow" },
        flowRef: { type: "string", description: "flow: the flow notebook it runs, repo:<path>" },
      },
    },
    variable: {
      allOf: [ref("pair")],
      properties: { secret: { type: "boolean", description: "true: write value as an empty string, the value is set in the hub" } },
    },
    env: {
      type: "object",
      required: ["vars"],
      properties: {
        vars: listOf("variable"),
        profiles: {
          type: "array",
          description: "Accounts or hosts whose variables replace those of vars",
          items: { type: "object", required: ["id", "name", "vars"], properties: { id: string, name: string, vars: listOf("variable") } },
        },
        production: boolean,
      },
    },
  },
};
