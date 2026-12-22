# Pesticides OCR Register backend

- [Requirements](#requirements)
  - [Node.js](#nodejs)
- [Local development](#local-development)
  - [Setup](#setup)
  - [Development](#development)
  - [Testing](#testing)
  - [Production](#production)
  - [Npm scripts](#npm-scripts)
  - [Formatting](#formatting)
    - [Windows prettier issue](#windows-prettier-issue)
- [API endpoints](#api-endpoints)
- [Database seeding](#database-seeding)
- [Docker](#docker)
  - [Development image](#development-image)
  - [Production image](#production-image)
  - [Docker Compose](#docker-compose)
  - [Dependabot](#dependabot)
  - [SonarCloud](#sonarcloud)
- [Licence](#licence)
  - [About the licence](#about-the-licence)

## Requirements

### Node.js

Please install [Node.js](http://nodejs.org/) `>= v24` and [npm](https://nodejs.org/) `>= v11`. You will find it
easier to use the Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
cd pesticides-ocr-backend
nvm use
```

## Local development

### Setup

Install application dependencies:

```bash
npm install
```

### Environment variables

Create your local `.env` file from the example before running the app:

```bash
cp .env.example .env
```

The file may be left empty, but it must exist: the development script runs
`node --watch --env-file-if-exists=.env`, and `--watch` fails to start with an
`ENOENT` error if the `.env` file is missing. `.env` is git-ignored, so any
values you add stay local.

### Git hooks

Install git hooks (optional)

```bash
npm run git:hooks
```

### Development

To run the application in `development` mode run:

```bash
npm run dev
```

### Testing

To test the application run:

```bash
npm run test
```

### Production

To mimic the application running in `production` mode locally run:

```bash
npm start
```

### Npm scripts

All available Npm scripts can be seen in [package.json](./package.json).
To view them in your command line run:

```bash
npm run
```

### Formatting

#### Windows prettier issue

If you are having issues with formatting of line breaks on Windows update your global git config by running:

```bash
git config --global core.autocrlf false
```

## API endpoints

| Endpoint                       | Method    | Description                                                                                                                                                                |
| :----------------------------- | :-------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/health`                      | GET       | Health check                                                                                                                                                               |
| `/register`                    | POST      | Submit a pesticide registration application, once its contact email is verified (see [POST /register](#post-register))                                                     |
| `/search`                      | GET       | Partial-match search of the register, paginated                                                                                                                            |
| `/export`                      | GET       | A reference or free-text match, as a CSV download                                                                                                                          |
| `/registrations/{reference}`   | GET       | A registration, as a case officer (Entra) or its own applicant (external-access token) — a shared route (see [External-user RBAC](#external-user-rbac))                    |
| `/registrations/{reference}`   | PATCH     | Update a registration, as a case officer (Entra) or its own applicant (external-access token) — a shared route (see [External-user RBAC](#external-user-rbac))             |
| `/registrations/{reference}`   | DELETE    | Soft delete a registration, recording who, when and why (see [DELETE /registrations/{reference}](#delete-registrationsreference))                                          |
| `/whoami`                      | GET       | Authenticated staff caller's identity, roles and allowed actions                                                                                                           |
| `/metrics/*`                   | GET, POST | Journey metrics (see [Journey metrics](#journey-metrics))                                                                                                                  |
| `/email-verifications`         | POST      | Email a magic link to confirm the applicant's address (see [POST /email-verifications](#post-email-verifications))                                                         |
| `/email-verifications/verify`  | POST      | Use up a magic link, confirming the address, and optionally authorise access to one registration (see [POST /email-verifications/verify](#post-email-verificationsverify)) |
| `/email-verifications/current` | GET       | The journey's latest link: none, pending, expired or verified (see [GET /email-verifications/current](#get-email-verificationscurrent))                                    |
| `/addresses`                   | GET       | Addresses for a postcode, from the address service (see [GET /addresses](#get-addresses))                                                                                  |
| `/feature-flags`               | GET       | The resolved feature flags, for the frontend to gate its pages (see [Feature flags](#feature-flags))                                                                       |

### POST /register

Public, called by the frontend to submit an application. It needs the frontend's signed `x-journey-token` header, and the primary contact's email address must have been verified by magic link for that journey (see [POST /email-verifications](#post-email-verifications)) within `EMAIL_VERIFICATION_VERIFIED_TTL_SECONDS` (default 4 hours). The address is compared trimmed and lower-cased, as it was stored when the link was requested. The body is the registration itself:

**Request body:**

```json
{
  "businessActivities": ["using", "selling"],
  "businessName": "Company Name",
  "address": {
    "addressLine1": "1 Example Street",
    "addressLine2": "Village",
    "addressTown": "Town",
    "addressCounty": "County",
    "addressPostcode": "AB12 3CD",
    "addressRegion": "england"
  },
  "primaryContact": {
    "contactName": "Full Name",
    "contactJobTitle": "Farm manager",
    "contactTelephone": "01234567890",
    "contactEmail": "contact@example.com"
  },
  "usingPPPs": {
    "whoApplies": "contractor",
    "contractor": {
      "contractorName": "Contractor Ltd",
      "address": {
        "addressLine1": "2 Example Road",
        "addressTown": "Town",
        "addressPostcode": "AB12 3CE",
        "addressRegion": "wales"
      }
    },
    "professionalSectors": [
      "agriculture",
      "forestry",
      "Golf course maintenance"
    ],
    "agriSubsectors": ["arable", "potatoes"],
    "memberSchemes": ["red-tractor"],
    "storing": ["own", "third-party"],
    "storageLocation": ["main-address", "another-address"],
    "ownStorageAddresses": [
      {
        "addressLine1": "Unit 4",
        "addressTown": "Town",
        "addressPostcode": "AB12 3CF",
        "addressRegion": "scotland"
      }
    ],
    "storageContact": {
      "contactName": "Full Name",
      "contactJobTitle": "",
      "contactTelephone": "01234567890",
      "contactEmail": "storage@example.com",
      "businessName": "Storage Ltd"
    },
    "quantity": "60-149"
  }
}
```

This is the frontend journey's answers (v1.4). Some are only required when the journey asks for them, and an answer to a page the journey skipped is rejected (except `memberSchemes`, below):

- `address` is either an address in Great Britain, with `addressRegion` (`england`, `scotland` or `wales`), or `{ "internationalAddress": "..." }`, free text up to 500 characters. `addressCounty` is optional and only comes from an address lookup.
- `contactJobTitle` is optional on any contact, trimmed, and may be empty (up to 100 characters).
- `usingPPPs` is required when `businessActivities` includes `using`.
- `contractor` is required when `whoApplies` is `contractor`.
- `agriSubsectors`, `amenitySubsectors` and `hortiSubsectors` are required when `professionalSectors` includes `agriculture`, `amenity` or `horticulture`.
- `memberSchemes` is required (it can be empty, meaning none) when `professionalSectors` includes `agriculture` or `horticulture`, the only routes where the journey asks. It isn't allowed when `amenity` is the only one of those three sectors, and is optional otherwise (registrations saved before the journey stopped asking may have it).
- `professionalSectors` codes: `agriculture`, `amenity`, `business-premises`, `forestry`, `horticulture`, `public-services`, `schools-universities`, `sports-clubs`, and `conservation-environmental` (no longer offered, kept for older registrations).
- `professionalSectors`, the sub-sectors and `memberSchemes` are the ticked codes followed by at most one answer of the applicant's own from the page's Other box (1 to 100 characters).
- `storing` can include `no` only on its own. `storageLocation` is required when it includes `own`, and `storageContact` when it includes `third-party`.
- `ownStorageAddresses` (1 to 20 addresses) is required when `storageLocation` includes `another-address`.
- `quantity` is a band of litres or kilograms used a year: `1-29`, `30-59`, `60-149`, `150-399` or `400-plus`.

Answers that are sent are always validated. The allowed values are in `src/common/constants/registration-answers.js`.

**Response (201):**

```json
{ "reference": "PPP-ABC-123" }
```

Reference numbers use the format `{PREFIX}-XXX-XXX` (uppercase alphanumeric). The prefix defaults to `PPP` and is configurable via the `REFERENCE_PREFIX` environment variable, which must itself be upper-case letters or digits (the app refuses to start otherwise).

The payload is validated first, so an invalid one is a `400` whatever the header. Then:

| Status | `code`                   | When                                                                                                                                                                                                          |
| ------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 401    | `JOURNEY_TOKEN_INVALID`  | `x-journey-token` is missing or not validly signed                                                                                                                                                            |
| 403    | `EMAIL_NOT_VERIFIED`     | The contact email has no unused verification for this journey: it was never verified, was verified on another journey, changed after verification, was verified too long ago, or was already used to register |
| 503    | `SERVICE_NOT_CONFIGURED` | `JOURNEY_TOKEN_SECRET` or any other email verification setting (hash secret, link base URL, Notify key or template ID) isn't set on this tier                                                                 |

On a `403` the frontend sends the applicant back to verify the address. Nothing is saved on any of these.

A verification is single-use per journey, not per verification record: a successful `POST /register` spends every unused verification of that email on the journey, not just the newest. A journey can hold several (for example the applicant verifies one link, presses "send again" and verifies the new one too), and none of them can register a second submission, such as a back-button resubmit. `GET /email-verifications/current` stops reporting `verified` once the registration has used them. If the save itself fails, everything that attempt spent is given back, so the applicant can resubmit without verifying again. The claim on the newest record is one atomic update, so of any number of concurrent submissions exactly one succeeds. Evidence is checked server-side against the stored verification record; nothing the client sends other than the signed journey token is trusted.

`EMAIL_VERIFICATION_REQUIRED_FOR_REGISTRATION` (default `true`) turns the header and verification check on, so the API cannot be called directly to skip verification. A tier can set it to `false`, and deployed tiers log a warning at every boot while it is. The check is also skipped while the `emailVerification` feature flag is off, as applicants cannot verify then.

#### Contract test: every journey route is accepted by POST /register

[`contract/register-examples/`](./contract/register-examples/README.md) holds example submissions that between them take every branch of the frontend journey's routing (selling only, using PPPs, a contractor, Other sector, sectors without sub-sectors, forestry, amenity, every sub-sector page, Other scheme, each way of storing, an address outside the UK). `src/routes/registration/register-contract.test.js` posts each one to `POST /register` and expects `201 Created`, so a schema change that rejects a route the journey sends fails a test.

The frontend has an identical copy and checks its journey builds each one. When the schema or the journey changes, update the examples in the same pull request, copy them to the other repo, and run `npm run contract:check` to compare with the other repo's `main` (or `npm run contract:check -- <branch>` for a branch there). See the folder's README.

### GET /search

Needs the `registration:search` action (see [Access policy](#access-policy-eq-815)): no token is a `401`, a token whose roles don't allow it a `403`. Results are limited to the records the caller's roles may see. Searches the register on one or more partial criteria, a page at a time. Deleted registrations are never returned.

| Query              | Searches                      |
| ------------------ | ----------------------------- |
| `q`                | any of the fields below       |
| `reference`        | registration reference        |
| `organisationName` | business name                 |
| `applicantName`    | primary contact's name        |
| `email`            | primary contact's email       |
| `town`             | address town                  |
| `postcode`         | address postcode              |
| `page`             | page number (default 1)       |
| `pageSize`         | results per page (default 10) |

At least one criterion is required, blank ones are ignored, and every one supplied must match. Matching is case-insensitive and partial (`reference=ABC` finds `PPP-ABC-123`, and a full reference finds just that registration); `*` stands for any run of characters (`reference=PPP-*-123`), up to 5 per term, and a run of `*` counts as one. Results are newest `submittedAt` first, ties broken by reference, so pages are stable.

`pageSize` is capped by `SEARCH_MAX_PAGE_SIZE` (default 100, at least 1) and `page` at 10000. A missing criterion, an invalid or out-of-range `page` or `pageSize`, a wildcard-only term, or an unknown parameter is a `400` whose message lists every problem. A page past the last is an empty `data` list with the same totals.

```json
{
  "data": [
    {
      "reference": "PPP-ABC-123",
      "submittedAt": "2026-08-11T09:30:00.000Z",
      "version": 1,
      "businessName": "Example Organisation",
      "primaryContact": {
        "contactName": "Jane Doe",
        "contactEmail": "jane.doe@example.com"
      }
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 10,
    "totalRecords": 142,
    "totalPages": 15
  }
}
```

Rows are registrations as stored, limited to the fields the register shows (reference, submittedAt, status, business name, activities, main customer, address, primary contact, address activities, quantity), plus its `version` (`0` for a registration stored without one), which a change such as a delete must send back; display mapping is the caller's concern.

### GET /export

Needs the `registration:export` action, with rows limited the same way as `/search`. Returned as a CSV download (`ocr-registrations.csv`). Takes exactly one of `?reference=` (one exact reference, using the configured `REFERENCE_PREFIX`) or `?q=` (a literal free-text match on the same fields as `/search`; blank exports the whole register). A reference exports one record, or just the header row if it doesn't exist. A term exports every match, up to `EXPORT_MAX_ROWS` (default 10000, at least 1); a larger match is a `400` asking for a narrower search, rather than a truncated file. Deleted registrations are never exported.

### GET /registrations/{reference} (shared: case officer or applicant)

A shared route (see [External-user RBAC](#external-user-rbac)): accepts **either** a staff Entra bearer token whose roles allow `registration:read` **or** an applicant's `Authorization: Bearer <externalAccessToken>`, where the token's registration must match `{reference}` **and** a currently active grant must exist for it. Returns the registration exactly as stored, including its current `version` — read this response's `version` immediately before a `PATCH`, since it may have changed since any earlier read.

```json
{
  "reference": "OCR-ABC-123",
  "version": 2,
  "businessName": "Example Organisation",
  "primaryContact": {
    "contactName": "Jane Doe",
    "contactTelephone": "01234567890",
    "contactEmail": "jane.doe@example.com"
  }
}
```

| Response | When                                                                                                                                                      |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `200`    | The registration                                                                                                                                          |
| `401`    | The bearer token is missing, invalid or expired (on whichever strategy actually matched it)                                                               |
| `403`    | The caller's roles don't allow reading this record. For an applicant: the token does not name this reference, or its grant is missing, expired or revoked |

### PATCH /registrations/{reference} (shared: case officer or applicant)

Same auth as the `GET` above, but for the `registration:update` action. The body must include the **`version` from the caller's own most recent `GET`** of this registration (optimistic concurrency, same rule as `DELETE` below), plus the changed fields. Unlike the old `unknown(true)` behaviour, the payload is validated against an explicit field schema: unknown or dotted keys (e.g. `"primaryContact.contactEmail"`) are rejected with `400` rather than silently accepted. The editable fields are `businessActivities`, `businessName`, `address`, `primaryContact` and `usingPPPs`, which is replaced as a whole.

```json
{
  "version": 2,
  "reason": "Contact details updated at the applicant's request",
  "primaryContact": {
    "contactName": "Jane Doe",
    "contactTelephone": "01234567890",
    "contactEmail": "jane.doe@example.com"
  }
}
```

`reason` is optional, up to 500 characters, trimmed, and recorded in the update's history entry (see [Registration history](#registration-history)); an empty or blank reason isn't recorded. It doesn't count as a change, so the body must also include at least one field to change.

**Response (200):** the updated registration, with its new `version`.

| Response | When                                                                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `200`    | Updated: the registration as stored, with the incremented `version`                                                                                        |
| `400`    | `version` is missing or not an integer, `reason` is too long, no field to change is given, the body has an unknown/dotted field, or is otherwise invalid   |
| `401`    | The bearer token is missing, invalid or expired (on whichever strategy actually matched it)                                                                |
| `403`    | The caller's roles don't allow updating this record. For an applicant: the token does not name this reference, or its grant is missing, expired or revoked |
| `404`    | There's no such registration (authorisation was already confirmed, so this means data inconsistency, not an authorisation failure)                         |
| `409`    | The registration has changed since `version` was loaded — reload and retry (`VersionConflictError`)                                                        |

Changing `primaryContact.contactEmail` to a **different** address in this call **revokes every existing grant on the registration** (for every identity that ever held one), in the **same transaction** as the update itself — see [External-user RBAC](#external-user-rbac). The new email must go through `POST /email-verifications` → `POST /email-verifications/verify` (with this `reference`) again before anyone, including the same applicant, can access the registration. Editing other contact details (name, telephone), or re-sending the same email, does **not** revoke access: the new and stored emails are compared normalised (trimmed, lower-cased).

### DELETE /registrations/{reference}

Needs the `registration:delete` action. Soft deletes the registration: it stays in the database, marked as deleted, and stops appearing in search and export (the registration metrics still count it as completed). Its history gets a `delete` entry recording the case officer (their Entra subject) and the reason, if one is given (see [Registration history](#registration-history)).

```json
{ "version": 3, "reason": "Duplicate registration" }
```

`version` is required: the version the case officer loaded (from `/search`). `reason` is optional, up to 500 characters, trimmed.

| Response | When                                                                                                                 |
| -------- | -------------------------------------------------------------------------------------------------------------------- |
| `200`    | Deleted: `{ "reference", "version", "deletedAt" }`, with the new version                                             |
| `400`    | The reference isn't a valid reference, or the body is missing, has an unknown field or an invalid `version`/`reason` |
| `404`    | There's no such registration, or it's already deleted. Nothing is changed and no history is written                  |
| `409`    | The registration has changed since that version was loaded. Reload it and try again                                  |

### GET /registrations/{reference}/history (EQ-543)

Needs the `registration:history` action. History remains accessible for
soft-deleted registrations. Responses (including errors) use `Cache-Control: no-store`.

Returns snapshot history in descending version order through the repository.
Optional query parameters:

| Parameter       | Behaviour                                                                 |
| --------------- | ------------------------------------------------------------------------- |
| `pageSize`      | Integer from 1 to 100; defaults to 50                                     |
| `beforeVersion` | Positive safe integer; only versions strictly less than this are returned |

Example: `GET /registrations/PPP-ABC-123/history?pageSize=2&beforeVersion=10`

```json
{
  "data": [
    {
      "reference": "PPP-ABC-123",
      "version": 9,
      "operation": "update",
      "at": "2026-11-05T10:00:00.000Z",
      "by": { "type": "case_officer", "id": "opaque-entra-subject" },
      "reason": "Corrected business name",
      "requestId": "request-id",
      "snapshot": {
        "reference": "PPP-ABC-123",
        "version": 9,
        "businessName": "Example Organisation"
      }
    }
  ],
  "pagination": { "pageSize": 2, "nextBeforeVersion": null }
}
```

Each entry includes the stored metadata and full snapshot, excluding the history
document's MongoDB `_id`; optional `reason` and `requestId` appear only when stored.
Dates are serialised as ISO timestamps. Snapshots can contain personal data and
must be handled with the same care as registrations.

When more entries exist, `nextBeforeVersion` is the last returned version. Pass it
as `beforeVersion`, keeping `pageSize` unchanged, to fetch the next page. A null
cursor means there is no next page. Version gaps are supported; new versions added
between requests do not shift older pages. This is not a transaction spanning
multiple requests: restart without a cursor to see newer versions.

The database reads at most `pageSize + 1` entries to determine whether another page
exists, using the existing `{ reference: 1, version: 1 }` index in reverse version
order. It queries only the history collection through the repository, without
counting or loading the complete history or looking up the current registration.
If no history matches the reference and optional cursor, it returns `404`,
including when a registration exists without history or the cursor is exhausted.

| Response | When                                                                                |
| -------- | ----------------------------------------------------------------------------------- |
| `200`    | A non-empty history page matching the reference and optional cursor                 |
| `400`    | Invalid reference, pagination value, or unknown query parameter                     |
| `401`    | Missing or invalid authentication                                                   |
| `403`    | The caller's roles don't allow `registration:history`                               |
| `404`    | No history matches the reference and optional cursor, including an exhausted cursor |
| `500`    | Retrieval failed; the error is logged and details are not exposed                   |

History can still be read if its current registration is absent. Retrieval changes
neither registration data nor history, and does not create an audit history entry.

### POST /email-verifications

Public, called by the frontend to send (or resend) a magic link that confirms the applicant owns their email address. It needs the frontend's signed `x-journey-token` header, which binds the link to the journey. A new link supersedes the journey's earlier ones, so only the latest works. The body is at most 1 KB:

```json
{ "email": "jane.smith@example.com" }
```

**Response (202):** when the link stops working, and the earliest time the journey can ask for another. The response never includes the email address, token or any ID.

```json
{
  "expiresAt": "2026-10-15T10:15:00.000Z",
  "resendAvailableAt": "2026-10-15T10:01:00.000Z"
}
```

Errors carry a stable `code` for the frontend to branch on:

| Status | `code`                   | When                                                                                     |
| ------ | ------------------------ | ---------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`       | The email is missing, invalid or over 254 characters, or the body has other fields       |
| 401    | `JOURNEY_TOKEN_INVALID`  | `x-journey-token` is missing or not validly signed                                       |
| 429    | `RESEND_COOLDOWN`        | Within the cooldown since the journey's last email. `Retry-After` gives the seconds left |
| 429    | `RATE_LIMITED`           | A cap on emails per address, per journey or overall was reached. `Retry-After` is set    |
| 502    | `EMAIL_SEND_FAILED`      | Notify refused the email or couldn't be reached. Nothing is stored and no quota is used  |
| 503    | `SERVICE_NOT_CONFIGURED` | A secret, the link base URL, the Notify key or the template ID isn't set on this tier    |

The limits (`EMAIL_VERIFICATION_*` in [.env.example](.env.example)) are counted in Mongo, so they hold across instances. There's no per-IP limit, because CDP doesn't pass the client IP on.

### POST /email-verifications/verify

Public, called when the applicant presses Confirm on the page the magic link opens (never when the page loads, as email scanners open links too). The body is at most 1 KB:

```json
{ "token": "<the 43-character token from the link>" }
```

`x-journey-token` is optional here. It only decides `sameJourney`: without it, or from another browser, the link still verifies, against the journey that asked for it.

**Response (200):**

```json
{ "outcome": "VERIFIED", "sameJourney": true }
```

A link verifies once: of any number of concurrent attempts, exactly one succeeds.

| Status | `code`                | When                                                                                      |
| ------ | --------------------- | ----------------------------------------------------------------------------------------- |
| 400    | `TOKEN_INVALID`       | The token isn't 43 characters of base64url, or the body has other fields. Nothing is read |
| 404    | `TOKEN_INVALID`       | No link has this token, or its record has been purged                                     |
| 410    | `TOKEN_EXPIRED`       | The link wasn't used within `EMAIL_VERIFICATION_LINK_TTL_SECONDS`                         |
| 410    | `TOKEN_SUPERSEDED`    | A newer link was sent for the journey                                                     |
| 409    | `TOKEN_ALREADY_USED`  | The link has been used. The body also has `sameJourney`, as for a 200                     |
| 500    | `VERIFICATION_FAILED` | Unexpected error                                                                          |

#### Optional `reference`: authorise access to an existing registration

An applicant returning to view/edit a registration they already submitted includes its `reference` in the body:

```json
{
  "token": "<the 43-character token from the link>",
  "reference": "OCR-ABC-123"
}
```

The link must still verify exactly as above. Only once it has, the backend checks that the **verified email matches that registration's own `primaryContact.contactEmail`** (trimmed, lower-cased comparison) before doing anything else — verifying an email only proves control of the inbox, not entitlement to any particular registration. If it matches, the response additionally includes a short-lived `externalAccessToken` (see [External-user RBAC](#external-user-rbac)):

```json
{ "outcome": "VERIFIED", "sameJourney": true, "externalAccessToken": "<jwt>" }
```

If it does not match — including when `reference` does not correspond to any registration at all — the request is refused with the same generic denial either way, so the response can never be used to learn whether a reference exists or who owns it:

| Status | `code`                       | When                                                                                                                   |
| ------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 403    | `REGISTRATION_ACCESS_DENIED` | The link verified, but the verified email is not the registration's own contact email, or the reference does not exist |

Omitting `reference` entirely keeps the original behaviour unchanged (no entitlement check, no token) — this is the path a brand-new submission's verification still takes.

### GET /email-verifications/current

Public, needs `x-journey-token`. The state of the journey's latest link, so the browser that asked for it can carry on after the link is used on another device. Nothing about the address goes in the URL or the response; the frontend checks it still holds the address it asked about.

**Response (200):**

```json
{
  "status": "verified",
  "expiresAt": "2026-10-15T10:15:00.000Z",
  "verifiedAt": "2026-10-15T10:03:12.000Z",
  "resendAvailableAt": "2026-10-15T10:01:00.000Z"
}
```

| `status`   | Meaning                                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `none`     | No link has been sent for the journey. The dates are `null`                                                                  |
| `pending`  | The latest link is live                                                                                                      |
| `expired`  | The latest link can't be used any more, and its address isn't verified                                                       |
| `verified` | The latest link's address was verified for the journey within `EMAIL_VERIFICATION_VERIFIED_TTL_SECONDS`. `verifiedAt` is set |

Errors: `401 JOURNEY_TOKEN_INVALID`, or `503 SERVICE_NOT_CONFIGURED` without `JOURNEY_TOKEN_SECRET`.

### GET /addresses

Public, needs `x-journey-token`. Finds the addresses for a postcode through the address service on APIM, for the frontend's postcode search. Query: `postcode` (a UK postcode, required) and `building` (a building name or number, optional, up to 100 characters).

**Response (200):**

```json
{
  "addresses": [
    {
      "addressLine1": "1 Example Street",
      "addressTown": "Exampletown",
      "addressPostcode": "AA1 1AA",
      "addressRegion": "england"
    }
  ]
}
```

Each address has the fields POST /register takes for an address: `addressLine1`, `addressLine2` (optional), `addressTown`, `addressCounty` (optional), `addressPostcode` and `addressRegion`. The same search must always return the addresses in the same order, because the frontend's select page uses their positions.

The address service's search operation isn't known yet, so for now the route gets an address service access token (logging "Address service token obtained" with the token's audience and client id when a new one is issued) and returns no addresses.

Errors: `400 VALIDATION_ERROR`, `401 JOURNEY_TOKEN_INVALID`, `503 SERVICE_NOT_CONFIGURED` without `JOURNEY_TOKEN_SECRET`, or `502 ADDRESS_SEARCH_FAILED` when the address service or its token can't be reached. The frontend shows no addresses and offers manual entry for any error.

The access token comes from AWS STS `GetWebIdentityToken` as the service's IAM role, exchanged with Entra for a token for the address service (workload identity federation), so it only works on CDP. It needs `ADDRESS_SERVICE_BASE_URL`, `ADDRESS_SERVICE_TENANT_ID`, `ADDRESS_SERVICE_CLIENT_ID` and `ADDRESS_SERVICE_SCOPE`.

### Email verification audit and monitoring

Each step is written to the CDP audit stream through `@defra/cdp-auditing`. Every event has `event`, the `journeyId` when there is one, and `emailHash` (an HMAC of the address under `EMAIL_VERIFICATION_HASH_SECRET`) when an address is involved. No event, metric or log line holds a token, token hash, link or address. In production the `x-journey-token` header is removed from request logs. Request bodies aren't logged, and no endpoint takes the token or address in its URL.

| Event                                 | Extra fields                                                                                                                                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EMAIL_VERIFICATION_LINK_REQUESTED`   |                                                                                                                                                                                                                               |
| `EMAIL_VERIFICATION_LINK_SENT`        | `expiresAt`                                                                                                                                                                                                                   |
| `EMAIL_VERIFICATION_LINK_SEND_FAILED` | `reason`: Notify's error type (`BadRequestError`, …) or the network error code                                                                                                                                                |
| `EMAIL_VERIFICATION_RATE_LIMITED`     | `limit`: `cooldown`, `email`, `journey` or `global`. Never returned to the caller                                                                                                                                             |
| `EMAIL_VERIFICATION_VERIFIED`         | `sameJourney`. With a `reference` supplied, recorded only once access has actually been granted (not when the link is merely consumed) — see "verifying with a reference" below                                               |
| `EMAIL_VERIFICATION_REJECTED`         | `code`: `TOKEN_INVALID`, `TOKEN_EXPIRED`, `TOKEN_SUPERSEDED` or `TOKEN_ALREADY_USED`                                                                                                                                          |
| `REGISTRATION_ACCESS_DENIED`          | `POST /email-verifications/verify` with a `reference` the verified email isn't entitled to. One event for both "no such registration" and "not yours" — the payload never reveals which (matching the identical 403 response) |
| `EMAIL_VERIFICATION_RESTORED`         | A consumed link was put back to `pending` after a later failure (grant or token issue), so the applicant can retry with the same link                                                                                         |
| `EMAIL_VERIFICATION_RESTORE_FAILED`   | The restore itself failed — the link is spent with no access granted; previously only a log line                                                                                                                              |
| `REGISTRATION_EMAIL_NOT_VERIFIED`     | A `POST /register` refused with `EMAIL_NOT_VERIFIED`                                                                                                                                                                          |

Counters, through `@defra/cdp-metrics`:

| Metric                           | Dimensions                  |
| -------------------------------- | --------------------------- |
| `emailVerificationLinkSent`      |                             |
| `emailVerificationSendFailed`    |                             |
| `emailVerificationRateLimited`   | `limit`, as for the event   |
| `emailVerificationVerified`      |                             |
| `emailVerificationRejected`      | `outcome`: the `code` above |
| `emailVerificationAccessDenied`  |                             |
| `emailVerificationRestored`      |                             |
| `emailVerificationRestoreFailed` |                             |
| `registrationEmailNotVerified`   |                             |

A failed audit write or metric is logged and never changes the response.

#### Verifying with a reference: why VERIFIED is recorded once, and what else is recorded

When `POST /email-verifications/verify` is called with a `reference` (external-user RBAC), the one-time link is consumed before access is granted, and a failed grant restores it to `pending` for a retry (see "POST /email-verifications/verify" above). To keep "verified" meaning "the applicant was granted access" rather than merely "the token was consumed":

- `EMAIL_VERIFICATION_VERIFIED` / `emailVerificationVerified` is recorded **once**, only after `grantAccessAndIssueToken` succeeds — never at the moment the link is consumed. A denied attempt followed by a successful retry, or a failed grant followed by a successful retry, each still records exactly one `EMAIL_VERIFICATION_VERIFIED`, not two.
- Each denied entitlement check (the pre-check before consuming the link, and the re-check immediately before granting) records one `REGISTRATION_ACCESS_DENIED` / `emailVerificationAccessDenied`, with the same payload shape whether the registration doesn't exist or just isn't the applicant's — so the audit trail can never be used to tell those two cases apart, even though it makes repeated attempts against a pending link visible.
- A link restored to `pending` after a later failure records `EMAIL_VERIFICATION_RESTORED` / `emailVerificationRestored`; if the restore itself fails, `EMAIL_VERIFICATION_RESTORE_FAILED` / `emailVerificationRestoreFailed` is recorded instead (and the original error is still returned to the caller).

Behaviour without a `reference` is unchanged: `EMAIL_VERIFICATION_VERIFIED` is recorded as soon as the link is consumed, since there is nothing left afterwards that could fail.

Proposed alerts:

- Notify failures above 5% of sends over 15 minutes: `emailVerificationSendFailed` / (`emailVerificationLinkSent` + `emailVerificationSendFailed`).
- The global cap is reached: any `emailVerificationRateLimited` with `limit` = `global`.
- Repeated `emailVerificationAccessDenied` from the same journey in a short window may indicate an applicant (or an attacker holding a valid link) probing for a valid registration reference.

The dashboards and alerts are set up in CDP and Grafana, not in this repository.

### Journey metrics

The digital completion metric, counted from the database for every applicant whether or not they accepted analytics cookies. Browser Google Analytics only sees applicants who accept, so these are the authoritative recorded totals; browser GA shows how consenting applicants move through the journey. Optional server delivery of milestone counts is described below.

The frontend records journey and feedback events, each at most once per session:

| Endpoint                             | Records                                                        |
| ------------------------------------ | -------------------------------------------------------------- |
| `POST /metrics/journey-starts`       | a journey start (the first question after the start page)      |
| `POST /metrics/journey-not-eligible` | an exit via the "You do not need to use this service" page     |
| `POST /metrics/feedback-starts`      | opening the feedback survey via the frontend `/feedback` route |
| `POST /metrics/feedback-returns`     | visiting the survey's return page, `/feedback/thank-you`       |

These are public, as applicants aren't signed in. The journey beacons are gated by the `journeyMetricsEvents` feature flag and the feedback beacons by `feedback`; a disabled beacon returns `404`. When `JOURNEY_TOKEN_SECRET` is set (the same value on the frontend), each must carry the frontend's signed per-session token in an `x-journey-token` header: a missing or forged token is a `401`, and a repeated one is stored once. Only a timestamp is stored, plus the token's session nonce when the token is required. All return `204`.

The read endpoints need the `metrics:read` action and accept optional inclusive `?from=` and `?to=` ISO dates:

| Endpoint                            | Returns                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `GET /metrics/journeys`             | the completion metric: starts, finishes, drop-outs and rates, by year and month |
| `GET /metrics/journey-starts`       | `{ total, byMonth }` of journey starts                                          |
| `GET /metrics/registrations`        | `{ total, byMonth }` of completed registrations, including any deleted since    |
| `GET /metrics/journey-not-eligible` | `{ total, byMonth }` of not-eligible exits                                      |

`GET /metrics/journeys` returns the overall figures (the life of the service, or the `from`/`to` period), plus the same per year and per month:

```json
{
  "starts": 6,
  "registrations": 3,
  "notEligible": 1,
  "feedbackStarted": 2,
  "feedbackReturned": 1,
  "finished": 4,
  "dropOuts": 2,
  "completionRate": 0.6667,
  "registrationRate": 0.5,
  "byYear": [
    {
      "year": "2026",
      "starts": 6,
      "registrations": 3,
      "notEligible": 1,
      "feedbackStarted": 2,
      "feedbackReturned": 1,
      "finished": 4,
      "dropOuts": 2,
      "completionRate": 0.6667,
      "registrationRate": 0.5
    }
  ],
  "byMonth": [
    {
      "month": "2026-03",
      "starts": 4,
      "registrations": 2,
      "notEligible": 1,
      "feedbackStarted": 1,
      "feedbackReturned": 1,
      "finished": 3,
      "dropOuts": 1,
      "completionRate": 0.75,
      "registrationRate": 0.5
    },
    {
      "month": "2026-04",
      "starts": 2,
      "registrations": 1,
      "notEligible": 0,
      "feedbackStarted": 1,
      "feedbackReturned": 0,
      "finished": 1,
      "dropOuts": 1,
      "completionRate": 0.5,
      "registrationRate": 0.5
    }
  ]
}
```

The dashboard API also includes `feedbackStarted` and `feedbackReturned` in the overall totals and every `byYear` / `byMonth` entry (EQ-706), using the same `metrics:read` auth and inclusive `from` / `to` filters. Months with only feedback are included. Feedback does not change `finished`, drop-outs or journey rates.

A journey is finished when it reaches either end point: a saved registration (`registrations`) or the "You do not need to use this service" page (`notEligible`). Drop-outs are starts minus finished, floored at zero. The completion rate is finished ÷ starts, the GDS completion rate; the registration rate is registrations ÷ starts. Rates are capped at 1, and are `null` with no starts. A journey can start in one month and finish in the next, and start events are best-effort, so monthly figures are approximate; periods before start tracking began have no starts to compare against.

### Feedback survey operations (EQ-706)

Feedback beacons use the same signed session token, unique nonce indexes and
timestamp-only recording pattern as journey beacons. No survey answers, scores,
contact details or registration data are stored. The nonce is retained solely
for deduplication. Feedback events are not sent to GA4.

The frontend creates a session/token for visitors without an existing journey,
including direct thank-you visits; the backend still rejects missing/invalid
tokens when `JOURNEY_TOKEN_SECRET` is configured. Repeated events in the same
session count once, but new sessions can count again. A visit to the thank-you
URL is a return-page count, not verified evidence of survey completion.

The survey owner must configure the Qualtrics end-of-survey redirect to the
environment's frontend `/feedback/thank-you` URL. Confirm survey ownership and
whether it is shared before changing it: use a dedicated copy or a service-specific
survey flow if shared, and a separate survey copy for dev/test. No applicant or
session identifiers are passed to Qualtrics or required on return. Satisfaction
scores remain in Qualtrics reports; dashboard UI changes are tracked under EQ-385.

### Optional GA4 server event delivery

Browser analytics (EQ-533) remains consent-dependent. Separately, the backend can send one Measurement Protocol event after each newly stored milestone, regardless of analytics cookie consent:

| Server event                   | Stored milestone                          |
| ------------------------------ | ----------------------------------------- |
| `server_journey_start`         | A new journey start                       |
| `server_journey_not_eligible`  | A new not-eligible exit                   |
| `server_registration_complete` | A registration committed with its history |

Deduplicated beacons and failed or rolled-back writes do not send events. Sending does not change the metrics API or existing dashboard.

Delivery is disabled unless **both** `GA_MEASUREMENT_ID` and `GA_API_SECRET` are set. Before enabling, obtain service owner/data protection approval for this exception to EQ-533's "nothing sent without consent" requirement, and confirm any required privacy/cookie notice changes. Carmen must validate the fixed-client-ID approach and reporting in the target property.

- Use the Measurement Protocol API secret for the configured web stream. Store `GA_API_SECRET` in CDP Secrets, never in source control or logs.
- Configure test, ext-test and prod only after approval. Leave the settings unset on local and perf-test.
- Confirm CDP outbound proxy access to `https://www.google-analytics.com/mp/collect`. Delivery uses `fetch` from `undici`, sharing the dispatcher configured by the existing proxy setup. Dispatcher regression tests do not replace live CDP connectivity validation.
- The JSON payload contains only the event name, the stored milestone's timestamp in microseconds, and `client_id: server-metrics-<environment>`. The client ID is fixed per environment, not derived from an applicant, browser or session. No applicant data, journey nonce, user ID, session ID, applicant IP override or applicant user agent is forwarded.
- Delivery is fire-and-forget with a two-second timeout and no retries. Failures produce a sanitised warning and cannot fail the saved milestone or hold up its response. A GA `2xx` acknowledges receipt, not successful processing: validate the payload and reconcile processed reports before enabling.
- Report the separate server **event counts** only. User/session counts and funnels are not meaningful for the fixed client ID; do not add server counts to the corresponding browser event counts.
- Compare processed server event counts with increases in backend metrics for controlled test journeys, using the same reporting period and timezone. Failed deliveries can leave GA below database totals; there is no guaranteed delivery or automatic reconciliation.
- There is no historical backfill. The backend currently buckets and filters dates in UTC; monthly comparison with a `Europe/London` GA property depends on the separate timezone-alignment change.

## Feature flags

Feature flags let unfinished or staged features ship turned off and be switched on per tier, without a code change. The backend is the single source of truth for both services. It gates its own routes, and it publishes the resolved values so the frontend can gate its pages and links.

| Piece                                                                    | Role                                                                                                                                                                                                                       |
| :----------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`src/feature-flags/definitions.js`](./src/feature-flags/definitions.js) | The registry. Every flag is declared here, and only here: its name, description and default.                                                                                                                               |
| `featureFlags` in [`src/config.js`](./src/config.js)                     | Generated from the registry. Each flag is a Boolean read from `FEATURE_FLAG_<NAME>` (e.g. `registerSearch` reads `FEATURE_FLAG_REGISTER_SEARCH`), which must be exactly `true` or `false`; any other value stops start-up. |
| [`src/plugins/feature-flags.js`](./src/plugins/feature-flags.js)         | Decorates `server.featureFlags` and `request.featureFlags`, and returns `404` for routes gated by a disabled flag.                                                                                                         |
| `GET /feature-flags`                                                     | Open endpoint returning `{ "featureFlags": { "registerSearch": false, ... } }` for the frontend.                                                                                                                           |

Every feature of the service sits behind a flag, and every flag defaults to off (on `dev` and locally, all are on; see below):

| Flag                   | Backend routes                                                                                                | Frontend pages                                                                           |
| :--------------------- | :------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------- |
| `addressService`       | `GET /addresses`                                                                                              | the postcode search for the business and storage addresses (finds no addresses when off) |
| `adminDashboard`       | none                                                                                                          | `/dashboard`                                                                             |
| `emailVerification`    | `POST /email-verifications`, `POST /email-verifications/verify`, `GET /email-verifications/current`           | `/verify-email` (skipped when off)                                                       |
| `feedback`             | `POST /metrics/feedback-starts`, `POST /metrics/feedback-returns`                                             | `/feedback`, `/feedback/thank-you`, and links to them                                    |
| `journeyMetricsEvents` | `POST /metrics/journey-starts`, `POST /metrics/journey-not-eligible`                                          | none; `/start` and `/not-eligible` skip their beacons when off                           |
| `registerExport`       | `GET /export`                                                                                                 | `/search/export`, and its link                                                           |
| `registerSearch`       | `GET /search`, `GET /registrations/{reference}` (also served by `registrationUpdate`)                         | `/search`, and its dashboard link                                                        |
| `registrationDelete`   | `DELETE /registrations/{reference}`                                                                           | none yet                                                                                 |
| `registrationHistory`  | `GET /registrations/{reference}/history`                                                                      | none yet                                                                                 |
| `registrationJourney`  | `POST /register`                                                                                              | `/start` to `/check-answers`, `/confirmation`, `/not-eligible`                           |
| `registrationUpdate`   | `PATCH /registrations/{reference}`, `GET /registrations/{reference}` (also served by `registerSearch`)        | `/update`, and the start page's update option                                            |
| `serviceMetrics`       | `GET /metrics/registrations`, `/metrics/journey-starts`, `/metrics/journey-not-eligible`, `/metrics/journeys` | `/dashboard/metrics`, and its dashboard link                                             |

**Dependent flags.** The applicant update journey needs both `registrationUpdate` and `emailVerification`: applicants get access to their registration only by verifying their email (`POST /email-verifications/verify`). With `registrationUpdate` on and `emailVerification` off, only case officers can update registrations, and the backend logs a warning at start-up. Turn the two on together.

Always on: `/health`, `/whoami` and `/feature-flags`.

Gate routes with `withFeatureFlag`, which sets the route's `options.plugins.featureFlag`. Whole route modules are gated where they're registered, in [`src/plugins/router.js`](./src/plugins/router.js); a module mixing features gates each route (see `src/routes/registration/registration.js`):

```js
import { FEATURE_FLAGS } from '#/feature-flags/definitions.js'
import { withFeatureFlag } from '#/feature-flags/with-feature-flag.js'

server.route(withFeatureFlag(FEATURE_FLAGS.REGISTER_SEARCH, search))
```

To serve a route when any of several flags is on, pass a list: `withFeatureFlag([FEATURE_FLAGS.REGISTER_SEARCH, FEATURE_FLAGS.REGISTRATION_UPDATE], route)` (as `GET /registrations/{reference}` does, being shared by search and update).

A gated route whose flags are all off returns `404`, so the feature looks absent. The check runs before authentication, so a disabled protected route never answers `401` or `403`. Inside handlers and services, branch with `request.featureFlags.isEnabled(FEATURE_FLAGS.REGISTER_SEARCH)`.

An undeclared flag fails loudly. `isEnabled('typo')` throws, and a route that references an unknown flag stops the server from starting.

To add a flag:

1. Declare it in `src/feature-flags/definitions.js` (off by default), saying which routes and pages it gates.
2. Gate the backend code with it, and add tests for both states.
3. Turn it on per tier by setting `FEATURE_FLAG_<NAME>=true` in `cdp-app-config`.

**All features on in `dev` and locally.** On the environments in `ALL_FEATURES_ON_ENVIRONMENTS` in `definitions.js`, every flag defaults to on, so features are available without any config:

- the CDP `dev` tier (`ENVIRONMENT=dev`);
- local development, such as `npm run dev` and the tests, where `ENVIRONMENT` is unset and defaults to `local`. CDP always sets `ENVIRONMENT`, so no deployed tier is `local`.

To turn a flag off there, set `FEATURE_FLAG_<NAME>=false` explicitly. Every other tier uses each flag's declared default (off), so turn features on per tier in `cdp-app-config`. The off state is tested in `src/plugins/router.feature-flags.test.js`.

Flags must hold on/off switches only, never secrets or per-user data, because `GET /feature-flags` is unauthenticated.

**Frontend coordination.** [pesticides-ocr-frontend](https://github.com/DEFRA/pesticides-ocr-frontend#feature-flags) reads `GET /feature-flags` through `OCR_BACKEND_URL`. It caches the values for `FEATURE_FLAGS_CACHE_TTL_SECONDS` (default 60) and uses them to 404 pages and hide links. The frontend has no flag env vars of its own, so flags are set per tier on the backend only.

- The frontend declares the flag names it uses in `src/server/common/constants/feature-flags.js`, and they must match the names here exactly.
- A frontend flag that the backend doesn't return is treated as off, and the frontend logs a warning. When renaming or removing a flag, change both services together, and roll out the backend flag before the frontend code that uses it.
- If the backend is unreachable, the frontend keeps its last known values. Before the first successful load, every flag is off.
- On the environments in the frontend's `ALL_FEATURES_ON_ENVIRONMENTS` (`dev` and local), a flag the backend hasn't returned (not loaded yet, unreachable, or not declared here) is treated as on instead. A value the backend does return is still used as-is.
- The backend still gates its own API routes, so a stale or bypassed frontend can't reach a disabled feature.

## API authorisation (EQ-413)

Protected routes require an `Authorization: Bearer <jwt>` header carrying a Microsoft Entra token. The reusable pieces live in [`src/auth/`](./src/auth):

- an `entra-bearer` Hapi auth **strategy** — in `live` mode it verifies the JWT signature against the Entra tenant JWKS and checks issuer, audience and expiry; in `mock` mode it decodes the token without verification (local/CI only, refused in production);
- the access policy in [`src/auth/access-policy.js`](./src/auth/access-policy.js), which decides what each role may do (see [Access policy](#access-policy-eq-815)).

Protect a route by naming the action it performs, never a role:

```js
import { ACTION, requireAccess } from '#/auth/access-policy.js'

export const example = {
  method: 'GET',
  path: '/example',
  options: { auth: requireAccess(ACTION.SEARCH) },
  handler: (request, h) => h.response(request.auth.credentials)
}
```

Routes without `options.auth` (e.g. `/health`) stay open. A request with no/invalid token gets `401`; a valid token whose roles don't allow the action gets `403`. Configure live mode via `AUTH_MODE=live` + the `ENTRA_*` variables (see `.env.example`). `GET /whoami` is a worked example.

> The exact token contract (whether the frontend forwards the Entra access token or ID token, i.e. the expected `audience`/`issuer`) is confirmed at Entra onboarding and is fully config-driven — no code change needed.

### Access policy (EQ-815)

`POLICY` in [`src/auth/access-policy.js`](./src/auth/access-policy.js) is the single place access is decided, and denies anything it doesn't list. Each role names the sign-in it comes from, the actions it may perform and which records it may see:

| Role            | Sign-in                            | Actions                                    | Records                |
| --------------- | ---------------------------------- | ------------------------------------------ | ---------------------- |
| `case_officer`  | Entra (`entra-bearer`)             | all                                        | all                    |
| `external_user` | Email verified (`external-bearer`) | `registration:read`, `registration:update` | their own registration |

Role names are fixed in the policy and must match the Entra app-role values exactly; the backend no longer reads `ENTRA_CASE_OFFICER_ROLE_VALUES`. A user's access is the union of their roles, and a role only counts when it arrives on its own sign-in (an Entra token carrying `external_user` gets nothing from it).

Every request passes three checks, each failing closed:

1. **Authenticate**: `requireAccess(action)` works out the strategies and the allowed roles from the policy, so Hapi returns `401` without a valid token and `403` without an allowed role.
2. **Single record**: handlers for one registration (`GET`, `PATCH`, `DELETE` and history) call `authorise(request, { action, reference })`, which passes if any of the caller's roles allows that record. For an applicant this checks the token's reference and the stored grant (active, not expired, not revoked). Any failure is a generic `403`.
3. **Lists**: `/search` and `/export` add `recordFilter(credentials, action)` to the database query, so records outside the caller's scope never leave the database. A role whose records can't be listed (such as `external_user`) gets a `403`.

The policy is checked when the service starts, and it refuses to start if an applicant role holds a staff-only action, or a role limited to some records holds `registration:history` or `metrics:read` (both span records, so they can't be limited). `GET /whoami` returns the caller's allowed `actions`, so the frontend can show only what the user can do.

To add a role, add its name to `src/common/constants/roles.js` and an entry to `POLICY`, then create the matching app role in Entra. Routes don't change.

### External-user RBAC

Verified external applicants (not Entra/staff users) are authorised through a **second**, independent auth strategy, `external-bearer` (`src/auth/external-bearer-scheme.js`). Both bearer schemes read the same `Authorization` header; each recognises only its own tokens (by issuer) and otherwise reports the token as "missing" rather than "invalid", so Hapi falls through to try the other strategy — a case officer's Entra token and an applicant's external-access token can each only ever be accepted by their own strategy, never the other's.

The registration's own owner (its `primaryContact.contactEmail`) gets access by supplying a `reference` when confirming their magic-link email:

```http
POST /email-verifications/verify
{ "token": "<link token>", "reference": "OCR-ABC-123" }

200 OK
{ "outcome": "VERIFIED", "sameJourney": true, "externalAccessToken": "<jwt>" }
```

**Entitlement is checked before any grant or token is issued.** Verifying the email only proves control of the inbox; it does not by itself prove entitlement to the requested registration. The backend compares the verified email against that registration's own `primaryContact.contactEmail` (`src/services/external-user/entitlement.js`) — a mismatch, or a reference that doesn't exist, both return the same generic `403 REGISTRATION_ACCESS_DENIED`, so the response never discloses which case applies, or whether the reference exists at all.

Only on a successful entitlement check does the backend:

1. record (or renew) an ownership grant (`ocr-registration-access` collection, `src/repositories/registration-access.js`);
2. return a short-lived, signed JWT (`externalUser.tokenTtlSeconds`, default 1800s) scoped to that one registration.

Omitting `reference` keeps today's behaviour unchanged: no entitlement check, no token, no lasting access — exactly as for a brand-new submission.

**Grant lifecycle**:

- A grant's `expiresAt` matches the access token's TTL — grant and token expire together. `expiresAt` is now required on every grant (it can never be set up to never expire), and a unique index on `{ subject, reference }` guarantees one active grant per pair.
- Re-verifying the same email for the same reference **renews** the existing grant (new `grantedAt`/`expiresAt`, any prior revocation cleared) rather than creating a duplicate; entitlement is re-checked every time.
- A grant can be explicitly revoked (`revokeAllForReference`); an expired or revoked grant is treated as not-permitted.
- **Changing the registration's contact email** (`PATCH /registrations/{reference}` with a `primaryContact.contactEmail` that differs from the stored one once normalised) revokes every existing grant on that registration, in the **same transaction** as the update itself (via `request.registrations.withTransaction`) — so a failure part-way through can never leave the old email still holding access. The new email must re-verify (and pass the entitlement check again) before anyone can access the registration.

#### `GET`/`PATCH /registrations/{reference}` are shared routes

Unlike every other route, these two accept **either** population — a case officer (Entra) or a verified external applicant — because an admin editing UI needs the same endpoints case officers already have. Both roles are allowed `registration:read` and `registration:update` in the policy, so `requireAccess` accepts either strategy:

```js
import { ACTION, authorise, requireAccess } from '#/auth/access-policy.js'

options: { auth: requireAccess(ACTION.READ) },
handler: async (request, h) => {
  await authorise(request, { action: ACTION.READ, reference: request.params.reference })
  // ...
}
```

Role alone is never enough: `authorise()` must be called from the handler on every request, and applies the record scope of each of the caller's roles (see [Access policy](#access-policy-eq-815)). Staff-only routes (`/search`, `/export`, `DELETE`, history, metrics, `/whoami`) accept only the `entra-bearer` strategy, which an external-user token can never satisfy, and vice versa.

`PATCH`'s payload is validated against an explicit field schema (`unknown(false)`) rather than accepting arbitrary keys — a dotted key such as `"primaryContact.contactEmail"` is rejected outright, so the contact-email-change check can safely read the parsed, nested value rather than guessing at a flattened key. The changes are then merged into the stored registration and the **result** is validated against the same full schema `POST /register` uses, so cross-field rules still hold (for example, removing `seller-amateur` from `businessActivities` without a `mainCustomer`, or adding `use` to `addressActivities` without a `quantity`, returns `400`). A version conflict on either shared route returns `409`; a bad request (including an unknown/dotted PATCH field) returns `400`.

**Operational note — the new contact email is not verified on PATCH.** Unlike `POST /register` (which requires the contact email to be verified for the journey), `PATCH` accepts a new `primaryContact.contactEmail` without proving the caller owns it. For an applicant this means a typo locks them out until the correct address is fixed; whoever controls the new address can verify for this reference and gain access. The same applies when a case officer edits the email, since they can't pass email verification for an address they don't own. This is accepted for now and should be taken into account operationally (for example, confirming a changed address with the applicant out of band).

Requires `EXTERNAL_USER_TOKEN_SECRET` to be set (see `.env.example`) — the service now **fails to start** outside the local tier without it, rather than only failing at request time, so a missing secret can never turn into a `500` for a caller who has already used up their one-time magic link.

## Registration history

Submission, search, export and the registrations metric all read and write registrations through the audited repository (`src/repositories/audited-repository.js`), which every request has as `request.registrations`. The `ocr-registration_history` collection keeps one entry per version of a registration, through `src/repositories/registration-history.js`. Entries can be added and read but never changed or removed. The audited repository's `create`, `update` and `softDelete` each add an entry, in the same transaction as the registration change, so neither is saved without the other. Each takes `by` (who made the change: `{ type: 'applicant' }`, or `{ type: 'case_officer', id }` with the Entra subject ID), and optionally `reason` and `requestId`. `update` and `softDelete` also require `expectedVersion` (see [Version conflicts](#version-conflicts)). These are checked before anything is written, and `by.id` is never an email address. To group several changes, pass them the session from the repository's `withTransaction` (no other session is accepted): if any of them fails, including its input checks, the whole transaction rolls back and `withTransaction` rejects with that error, even if your code caught it. Don't call `withTransaction` inside another one; pass the session down instead, as a nested call starts a separate transaction.

| Field       | Required | Contents                                                                                         |
| ----------- | -------- | ------------------------------------------------------------------------------------------------ |
| `reference` | yes      | the registration's reference                                                                     |
| `version`   | yes      | the version this entry records                                                                   |
| `operation` | yes      | `create`, `update` or `delete`                                                                   |
| `at`        | yes      | when the change was made                                                                         |
| `by`        | yes      | who made it: `{ type, id }`, where `type` is `applicant` or `case_officer`, and `id` is optional |
| `reason`    | no       | why, where the operation needs one                                                               |
| `requestId` | no       | the request that made the change                                                                 |
| `snapshot`  | yes      | the complete registration as it was at this version                                              |

Versions start at 1 when a registration is created, and each successful change adds the next one, kept in the registration's `version` field, for example: 1 created, 2 updated, 3 deleted. A registration stored before versions were added, with no `version` field, counts as version 0 and gets version 1 on its first change, so its history has no `create` entry. A unique index on `reference` + `version` rejects a second entry for the same version. The snapshot must be of the same registration as the entry.

### Version conflicts

`update` and `softDelete` also require `expectedVersion`: the version the caller loaded, a non-negative integer. The change is made only if the registration is still at that version, so two people editing the same registration can't overwrite each other's changes. If it has changed since, nothing is saved and the call rejects with a `VersionConflictError` (`src/repositories/version-conflict-error.js`), with `code: 'VERSION_CONFLICT'`, the `reference`, the `expectedVersion` and the `currentVersion`. APIs should return it as `409 Conflict`. A registration that doesn't exist, or is deleted, isn't a conflict: the call returns `null` (`404 Not Found`). Inside `withTransaction`, a conflict rolls back the whole transaction, like any other failure.

## Data-access boundary

Registration data is reached only through `src/repositories` (routes → services → repositories → MongoDB), so audit history, soft-delete, transactions and version checks aren't bypassed by normal application code. `npm run lint` (part of the pull request checks) fails if application code outside the exceptions below:

- imports the `mongodb` or `mongo-locks` packages,
- imports the `OCR_REGISTRATION_COLLECTION`, `OCR_REGISTRATION_HISTORY_COLLECTION`, `REGISTRATION_ACCESS_COLLECTION` or `AUDIT_HISTORY_COLLECTION` names from `src/common/constants/collections.js`, or
- opens one of those collections by name with `.collection('ocr-registration…')` or `.collection('audit_history')`, or
- loads the driver or `collections.js` with a dynamic `import()`, which the rules can't check.

Use `request.registrations` instead. The rules and the exceptions are in `eslint.config.js`, and `eslint.config.test.js` checks that they fail as intended. The exceptions are explicit:

| Exception                                                                                             | Why                                                      |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `src/repositories/**`                                                                                 | the persistence layer                                    |
| `src/plugins/mongodb.js`                                                                              | opens the connection and builds the repositories         |
| `src/**/*.test.js`, `scripts/delete-seed.test.js`, `src/routes/registration/registration.fixtures.js` | seed, check and clean up test data                       |
| `scripts/seed.js`, `scripts/delete-seed.js`                                                           | development-only seed data, which the service never runs |

The rule applies to user (registration) data only. The email-verification (`ocr-email-verifications`, `ocr-email-verification-rate-limits`) and metrics collections aren't user data and aren't restricted, so their services still use `request.db` directly. Access grants (`ocr-registration-access`) are restricted, and go through `src/repositories/registration-access.js` rather than the audited repository. Lint can't see through a variable collection name or a raw `request.db` handle, so review those in code review. `createRegistrationAccessRepository({ db: request.db })` in `src/auth/require-own-registration.js`, `src/routes/registration/registration.js` and `src/routes/email-verification/email-verifications.js` hands the handle to a repository and is an approved technical exception. A new exception needs a reviewed change to the list in `eslint.config.js`, with the reason added to this table; don't disable the rule inline.

## Database seeding

Seed scripts are available for local development and testing.

### Seed records

Insert sample registration records. Each one matches the current `POST /register` schema and uses the same `PPP-XXX-XXX` reference as a real submission, with `isSeeded: true` to mark it as seed data:

```bash
npm run db:seed                 # insert 10 records (default)
npm run db:seed -- --count=50   # insert 50 records
```

### Delete seeded records

Remove all seeded records (those marked `isSeeded: true`):

```bash
npm run db:seed:delete
```

Both scripts read `MONGO_URI` and `MONGO_DATABASE` from your `.env` file (or environment).

## Docker

Build:

```bash
docker build --no-cache --tag pesticides-ocr-backend .
```

Run:

```bash
docker run -e PORT=3001 -p 3001:3001 pesticides-ocr-backend
```

### Docker Compose

A local environment with:

- Floci for AWS services (S3, SQS, SNS etc)
- Redis
- MongoDB
- This service.
- A commented out frontend example.

```bash
docker compose up --build -d
```

Mock AWS resources can be created when Floci starts up by editing the scripts in `./compose/floci/start.d/`.
MongoDB records can also be created by editing the scripts in `./compose/mongo/`. They run only when the `mongodb-data` volume is first created, so run `docker compose down -v` to reset the data and run them again. The data is otherwise kept across `docker compose down`.

MongoDB runs as a single-member replica set (`rs0`), because multi-document transactions need a replica set, as on CDP. Connect with `directConnection=true` (the default `MONGO_URI`), so the same database works from inside Compose and from `npm run dev`. If your `.env` sets `MONGO_URI` without `directConnection=true`, add it, or the app and the seed scripts can't reach the Compose database. A standalone `mongod` still works for everything except transactions. The tests use an in-memory replica set, so they need no setup.

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
