CREATE UNIQUE INDEX "payment_attempts_provider_payment_id_account_key" ON "payment_attempts" ("provider", "provider_account_id", "provider_payment_id");
DROP INDEX "payment_attempts_provider_provider_payment_id_key";
CREATE UNIQUE INDEX "payment_attempts_provider_session_id_account_key" ON "payment_attempts" ("provider", "provider_account_id", "provider_session_id");
DROP INDEX "payment_attempts_provider_provider_session_id_key";
CREATE UNIQUE INDEX "refund_transactions_provider_refund_id_account_key" ON "refund_transactions" ("provider", "provider_account_id", "provider_refund_id");
DROP INDEX "refund_transactions_provider_provider_refund_id_key";
