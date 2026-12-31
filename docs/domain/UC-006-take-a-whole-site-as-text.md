---
id: UC-006
name: Take a whole public site as text
scope: [apps/server/src/routes/public.ts]
serves: [BR-004]
---
# UC-006 — Take a whole public site as text

## Intent
- Actor: Reader
- Trigger: they want to give an AI tool all the docs of a public site
- Goal: get the text of every public page with one address

## Main flow
1. (proposed) The reader, or their AI tool, opens the site's llms-full.txt.
2. (proposed) They get the address and the Markdown of each public guide and API page, in the order of llms.txt.

## Alternative flows
2a. (proposed) The site is larger than the file may be: it holds the pages that fit and ends with the addresses of the others.

## Exceptions
E1. (proposed) The site doesn't exist or has nothing public: the answer is the same "not found" for both.
E2. (proposed) Too many requests come from one address: the answer says when to try again.

## Postconditions
- Nothing is changed.

## Business rules
- **RULE-01** (proposed) The file holds the pages llms.txt lists for a signed-out visitor and no other, whoever asks.
- **RULE-02** (proposed) The text of the file is at most 5 MB, not counting the list of the pages left out, and no page is cut in the middle.

## Acceptance criteria
- **AC1** (proposed) (main, RULE-01) **Given** a site with public and private guides and endpoints **When** a visitor and a signed-in owner each open llms-full.txt **Then** both get every page of llms.txt with its address and Markdown, and nothing of a private one
- **AC2** (proposed) (main) **Given** a public site **When** llms.txt is opened **Then** it names the address of llms-full.txt
- **AC3** (proposed) (2a, RULE-02) **Given** a site whose pages are over 5 MB together **When** llms-full.txt is opened **Then** it holds whole pages up to 5 MB and lists the address of each page left out
- **AC4** (proposed) (E1) **Given** a site with nothing public and a name no site has **When** llms-full.txt of each is opened **Then** both answer the same 404
- **AC5** (proposed) (E2) **Given** an address over the public site's rate limit **When** it opens llms-full.txt **Then** it is told when to try again
