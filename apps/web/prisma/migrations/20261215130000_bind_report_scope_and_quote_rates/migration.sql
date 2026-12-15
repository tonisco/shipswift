-- A null company was previously ambiguous. Never infer scope from today's assignments.
ALTER TABLE report_exports ADD COLUMN scoped_company_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
UPDATE report_exports SET scoped_company_ids = ARRAY[company_id] WHERE company_id IS NOT NULL;
UPDATE report_exports SET status = 'expired' WHERE company_id IS NULL;
ALTER TABLE quote_versions ADD COLUMN rate_rule_version_id UUID REFERENCES rate_rule_versions(id) ON DELETE RESTRICT ON UPDATE CASCADE;
