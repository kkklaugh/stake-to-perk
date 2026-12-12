# Read a membership plan on a creator’s site

Stake to Perk separates the public plan from the member’s payment authority.
A creator site can display the plan minimum and schedule without handling a
wallet or asking the visitor to move funds. Displaying a plan does not
authenticate a member, verify an entitlement, or unlock content.

## Run against Cardano Preprod

```sh
PREVIEW_ONLY=1 just frontend
```

Open [the creator-site example](http://127.0.0.1:4173/creator-demo). The API
is served by the same loopback-only test frontend. No wallet, sign-in or paid
key is required for the public plan, subject to Preprod provider availability.
For a real external deployment, an operator would need a separate public
read-only service; do not expose this wallet test server to the Internet.

```sh
curl -fsS http://127.0.0.1:4173/v1/plans
curl -fsS http://127.0.0.1:4173/v1/plans/e7f38453b4b8282a9a2799b59ac240f4896e58e3b2c0ce20793e881b
```

`GET /v1/plans` lists only the demo deployment published by this server, not
the whole chain. `GET /v1/plans/{id}` reads that plan by its canonical
56-character lowercase hexadecimal policy ID. It verifies the NFT-anchored
registry and its terms against the deployed plan and reads the current
Preprod block height. `status` denotes schedule only: upcoming before the
first opening, active until the exclusive end block, then ended. It does
not indicate eligibility, pause state or reward receipt. The included
demonstration has already ended. The minimum is a string in lovelace
(1 tADA = 1,000,000 test lovelace). Next opening can be null.

Invalid IDs return 400; unpublished IDs return 404; non-GET methods return
405; and unconfirmed registry or unavailable chain state returns 503 rather
than fabricated data. No member rows, credentials, tokens or signatures are
returned. This API does not request cross-origin access.
