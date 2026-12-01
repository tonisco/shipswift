BEGIN;

-- Intake and dispatch lock the shipment first. Let any in-flight decision finish
-- before checking its inspection, and keep that decision stable during the repair.
LOCK TABLE shipments IN EXCLUSIVE MODE;

WITH pending_replacements AS (
    SELECT s.id, r.reference
    FROM shipments AS s
    JOIN bookings AS b ON b.id = s.booking_id
    LEFT JOIN cargo_invoices AS r
        ON r.shipment_id = s.id AND r.replaces_invoice_id IS NOT NULL
    WHERE s.next_milestone = 'Origin intake accepted; ready for dispatch'
      AND s.status IN ('booked', 'awaiting_pickup')
      AND (b.replaces_booking_id IS NOT NULL OR r.id IS NOT NULL)
      AND NOT EXISTS (
          SELECT 1 FROM intake_inspections AS i
          WHERE i.cargo_invoice_id = r.id AND i.outcome = 'accepted_at_intake'
      )
)
UPDATE shipments AS s
SET next_milestone = concat_ws(' ', 'Replacement cargo invoice', p.reference,
                               'requires origin intake inspection before dispatch'),
    updated_at = CURRENT_TIMESTAMP
FROM pending_replacements AS p
WHERE s.id = p.id;

COMMIT;
