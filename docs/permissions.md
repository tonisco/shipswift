# ShipSwift Permissions & Assurance Matrix

Updated for R0 foundation. Every `/api/v1/*` endpoint resolves the server session, verifies current PostgreSQL company membership, and checks role permissions before reading or mutating records.

## 1. Roles & Assurance

| Role              | Scope                                                                                                   | 2FA Requirement                           | Primary Surface                        |
| ----------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------- |
| `guest`           | Unauthenticated public forms & reference-based tracking lookup                                          | None                                      | Web public routes, Expo guest tracking |
| `customer_member` | Assigned company read/create within permitted workflows                                                 | Opt-in TOTP                               | Web `/client/*`, Expo                  |
| `customer_admin`  | Company settings, team membership/invitations, billing profile, all customer actions                    | Opt-in TOTP                               | Web `/client/*`, Expo                  |
| `operations`      | Assigned customer directory, quote pricing, booking confirmation, pickups, shipments, intake inspection | Mandatory TOTP (including social sign-in) | Web `/admin/*`                         |
| `finance`         | Invoices, settlements, refunds, claim financial approvals, margin reconciliation                        | Mandatory TOTP (including social sign-in) | Web `/admin/*`                         |
| `config_admin`    | Carriers, rate rules, service areas, notification templates, integration health                         | Mandatory TOTP (including social sign-in) | Web `/admin/*`                         |

## 2. Endpoint Group Permission Matrix

| Resource / Action                                                                                       | `guest`              | `customer_member`             | `customer_admin`                               | `operations`                     | `finance`                    | `config_admin`    |
| ------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------- | ---------------------------------------------- | -------------------------------- | ---------------------------- | ----------------- |
| `GET /api/v1/health`, `GET /api/v1/ready`                                                               | Allow                | Allow                         | Allow                                          | Allow                            | Allow                        | Allow             |
| Public intake (`POST /public/inquiries`, `POST /public/quote-requests`, `POST /public/tracking/lookup`) | Allow (rate-limited) | Allow                         | Allow                                          | Allow                            | Allow                        | Allow             |
| Claim guest quote (`POST /public/quote-requests/claim`)                                                 | Deny                 | Allow (verified token)        | Allow (verified token)                         | Deny                             | Deny                         | Deny              |
| Self profile & active company (`GET /me`, `PATCH /me/preferences`, `POST /me/active-company`)           | Deny                 | Allow                         | Allow                                          | Allow                            | Allow                        | Allow             |
| Company creation & settings (`POST /companies`, `PATCH /companies/{companyId}`)                         | Deny                 | Read                          | Read/Write                                     | Assigned read                    | Assigned read                | Deny              |
| Team & invitations (`members`, `invitations`)                                                           | Deny                 | Read (own company)            | Manage (own company; cannot remove last admin) | Assigned read                    | Deny                         | Deny              |
| Customer directory (`GET/PATCH /customers*`)                                                            | Deny                 | Deny                          | Deny                                           | Assigned scope                   | Assigned read                | Deny              |
| Quote requests (`GET/POST/PATCH /quotes*`)                                                              | Deny                 | Own company drafts            | Own company drafts                             | Read & price drafts              | Read                         | Deny              |
| Quote pricing & issue (`versions`, `issue`)                                                             | Deny                 | Deny                          | Deny                                           | Allow (drafts only)              | Deny                         | Deny              |
| Quote acceptance (`POST /quotes/{quoteId}/accept`)                                                      | Deny                 | Own company                   | Own company                                    | Deny                             | Deny                         | Deny              |
| Bookings & confirmation (`GET /bookings*`, `confirm`, `reject`)                                         | Deny                 | Own company read              | Own company read                               | Confirm / reject                 | Read                         | Deny              |
| Booking amendments/cancellations (`booking-requests`)                                                   | Deny                 | Submit (own company)          | Submit (own company)                           | Decide                           | Read                         | Deny              |
| Shipments, pickups, intake, delivery (`shipments`, `pickups`, `delivery`)                               | Deny                 | Party-scoped read             | Party-scoped read                              | Manage & record evidence         | Read                         | Deny              |
| Documents (`documents*`)                                                                                | Deny                 | Parent-scoped read/upload     | Parent-scoped read/upload                      | Review & manage                  | Read (billing docs)          | Deny              |
| Invoices, settlements, receipts (`invoices*`, `receipts*`)                                              | Deny                 | Payer-scoped read             | Payer-scoped read                              | Read (no cost margin edit)       | Create, issue, reconcile     | Deny              |
| Payments & refunds (`checkout`, `reconcile`, `refunds*`)                                                | Deny                 | Payer-scoped checkout/request | Payer-scoped checkout/request                  | Deny                             | Reconcile & decide           | Deny              |
| Claims & invoice disputes (`claims*`, `invoice-disputes*`)                                              | Deny                 | Submit & view own             | Submit & view own                              | Intake & operational review      | Financial approval           | Deny              |
| Carriers, rate rules, service areas, templates, integrations                                            | Deny                 | Deny                          | Deny                                           | Carrier basic read (R3+)         | Deny                         | Manage (R6)       |
| Reports & audit log (`reports*`, `activity`)                                                            | Deny                 | Deny                          | Deny                                           | Scoped operational reports/audit | Scoped finance reports/audit | Integration audit |

## 3. Shipment Party Field-Level Visibility

| Party Role                | Allowed Visibility                                                                | Explicitly Hidden                                                            |
| ------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `guest` (tracking lookup) | Current milestone status, route origin/destination city, latest public timestamp  | Shipper/recipient PII, commercial documents, invoices, rates, internal notes |
| `sender`                  | Pickup details, cargo invoice/intake inspection, shipment milestones              | Internal carrier costs, operator notes, unrelated party billing details      |
| `recipient`               | Delivery window, destination milestones, delivery handoff evidence                | Freight pricing, invoices, carrier cost margins, internal notes              |
| `payer`                   | Authorized commercial documents, issued invoices, payment/refund status, receipts | Carrier actual cost lines and internal margin variance                       |

## 4. Cross-Cutting Enforcement Rules

1. **URL prefix never grants permission.** `/client/*` and `/admin/*` control presentation only; every check runs in server-side `AuthorizationPolicy` and application use cases.
2. **2FA assurance gate.** `twoFactorEnabled` alone never proves current-session assurance. Staff (`operations`, `finance`, `config_admin`) signing in via credentials or Google/Apple OAuth must pass TOTP verification for the active session before accessing `/api/v1/*` business resources.
3. **Independent financial approvals.** Cargo-loss share calculations, discretionary loss-making quotes, waived surcharges, and refunds require a distinct authorized finance approver different from the preparer.
4. **Immutable audit trail.** Authorization denials, membership changes, role transfers, deletions, and financial/intake decisions append immutable audit records with actor, company, request ID, and timestamp.
