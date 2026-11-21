# ShipSwift Permissions & Assurance Matrix

Updated for R0 foundation. Every `/api/v1/*` endpoint resolves the server session, verifies current PostgreSQL company membership, and checks role permissions before reading or mutating records.

## Roles

| Role              | Scope                                                                                                   | 2FA Requirement                           | Primary Surface                        |
| ----------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------- |
| `guest`           | Unauthenticated public forms & reference-based tracking lookup                                          | None                                      | Web public routes, Expo guest tracking |
| `customer_member` | Assigned company read/create within permitted workflows                                                 | Opt-in TOTP                               | Web `/client/*`, Expo                  |
| `customer_admin`  | Company settings, team membership/invitations, billing profile, all customer actions                    | Opt-in TOTP                               | Web `/client/*`, Expo                  |
| `operations`      | Assigned customer directory, quote pricing, booking confirmation, pickups, shipments, intake inspection | Mandatory TOTP (including social sign-in) | Web `/admin/*`                         |
| `finance`         | Invoices, settlements, refunds, claim financial approvals, margin reconciliation                        | Mandatory TOTP (including social sign-in) | Web `/admin/*`                         |
| `config_admin`    | Carriers, rate rules, service areas, notification templates, integration health                         | Mandatory TOTP (including social sign-in) | Web `/admin/*`                         |

## Cross-Cutting Rules

1. **URL prefix never grants permission.** `/client/*` and `/admin/*` control presentation; all authorization checks occur in server-side `AuthorizationPolicy` and application use cases.
2. **2FA assurance gate.** `twoFactorEnabled` alone never proves current-session assurance. Staff (`operations`, `finance`, `config_admin`) signing in via credential or Google/Apple OAuth must pass TOTP verification for the active session before accessing `/api/v1/*` business resources.
3. **Shipment party visibility.** Sender, recipient, and payer assignments are enforced consistently across web, Expo, downloads, exports, and outbound notifications.
4. **Independent approvals.** Financial approvals (cargo-loss payouts, discretionary loss-making quotes, waived surcharges, refunds) require an approver distinct from the preparer.
