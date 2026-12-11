# POST /register example submissions (contract)

Example submissions that, between them, take every branch of the registration
journey's routing (listed under "Branches covered" below). The same files are in
both repos:

- `pesticides-ocr-frontend/contract/register-examples/`: the frontend walks
  each route through the journey and checks the submission it sends to
  `POST /register` is the example's `submission`, exactly.
- `pesticides-ocr-backend/contract/register-examples/`: the backend posts each
  example's `submission` to `POST /register` and expects `201 Created`.

So a journey change that sends something different, or a schema change that
rejects a route, fails a test on that side before it reaches testers.

## Files

Each file is one route, named `NN-route-name.json`:

```json
{
  "description": "What the route is and which pages it asks",
  "submission": { "...": "the body sent to POST /register" }
}
```

| File                                   | Route                                                                                               |
| -------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `01-selling-only`                      | Sells PPPs only: no using PPPs questions                                                            |
| `02-using-standard`                    | Uses PPPs: applies them itself, agriculture, skips schemes (sends `[]`), stores at main address     |
| `03-selling-and-using`                 | Sells and uses PPPs: horticulture, stores only with a third party                                   |
| `04-contractor-applies`                | A contractor applies the PPPs; agriculture and horticulture                                         |
| `05-other-sector`                      | Sector described under Other: no sub-sectors, no schemes                                            |
| `06-newer-sectors`                     | The four sectors without sub-sectors: no schemes; stores at its main address and with a third party |
| `07-forestry-only`                     | Forestry only: no sub-sectors, no schemes; stores at one other address                              |
| `08-amenity-only`                      | Amenity only: amenity sub-sectors, no schemes                                                       |
| `09-all-subsector-pages`               | Agriculture, amenity and horticulture: every sub-sector page                                        |
| `10-other-scheme`                      | Agriculture and amenity; an agricultural sub-sector and an assurance scheme described under Other   |
| `11-storage-addresses-and-third-party` | Stores at its main address, two other addresses and a third party                                   |
| `12-international-address`             | Main business address outside the UK                                                                |

### Branches covered

Each branch in `pesticides-ocr-frontend/src/server/common/helpers/journey.js`
is taken by at least one example:

| Page                      | Next page                                        | Examples                  |
| ------------------------- | ------------------------------------------------ | ------------------------- |
| Business activities       | Who applies (uses PPPs) / check answers          | 02 / 01                   |
| Who applies               | Contractor address / professional sectors        | 04 / 02                   |
| Professional sectors      | Agricultural / amenity / horticultural / storing | 02 / 08 / 03 / 05, 06, 07 |
| Agricultural sub-sectors  | Amenity / horticultural / assurance schemes      | 09, 10 / 04 / 02          |
| Amenity sub-sectors       | Horticultural / assurance schemes / storing      | 09 / 10 / 08              |
| Horticultural sub-sectors | Assurance schemes                                | 03                        |
| Storing                   | Storage location / third party / quantity        | 02 / 03 / 04              |
| Storage location          | Storage addresses / third party / quantity       | 07, 11 / 06 / 02          |
| Storage addresses         | Add another / third party / quantity             | 11 / 11 / 07              |

## When to update them

In the same pull request as the change, in the repo you're changing:

- **The journey asks a new question, skips one, or stores an answer
  differently:** update the affected examples (or add one for a new route).
  The frontend contract test shows the submission the journey now builds.
- **The `POST /register` schema changes:** check every example still returns 201. If a route now needs an answer the journey doesn't ask, the journey
  must change too.

Then copy the same files into the other repo, in a pull request there, and
check they match:

```bash
npm run contract:check                    # against the other repo's main
npm run contract:check -- my-branch,main  # the first of these it has the folder on
```

### What the check does

`contract:check` compares this folder with the other repo's copy on GitHub and
lists any file that differs, exiting non-zero. It tries each branch given (the
argument, or `CONTRACT_REMOTE_REF`, default `main`) and uses the first one the
other repo has the folder on. If none has it, it fails, so a wrong branch name
or a moved folder can't switch the check off.

Both repos' pull request checks run it with the pull request's own branch name
first, then `main`. So:

- **Changing an example:** use the same branch name in both repos. Each pull
  request is then checked against the other's, and they can be merged in
  either order. Once one has merged, the other falls back to `main` and must
  match it.
- **A change in one repo only:** the other repo's `main` is the comparison, so
  it fails until the other copy matches.

Set `GITHUB_TOKEN` if GitHub rate-limits you; it is only sent to
`api.github.com`. Behind a proxy, run it with `NODE_USE_ENV_PROXY=1` and your
`HTTPS_PROXY`, and if the proxy inspects TLS (such as Zscaler),
`NODE_EXTRA_CA_CERTS` set to its root certificate.
