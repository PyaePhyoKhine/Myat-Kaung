-- Database rules for journals, item units and loan parties.
-- Triggers (not cross-table keys) so that a backup taken before this migration can still be restored.

-- #9: the lines of a journal entry balance when the transaction commits.
CREATE OR REPLACE FUNCTION assert_journal_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ids TEXT[] := ARRAY[]::TEXT[];
  target TEXT;
  difference NUMERIC;
BEGIN
  IF TG_OP <> 'INSERT' THEN ids := ids || OLD.entry_id; END IF;
  IF TG_OP <> 'DELETE' THEN ids := ids || NEW.entry_id; END IF;
  FOREACH target IN ARRAY ids LOOP
    SELECT COALESCE(SUM(debit), 0) - COALESCE(SUM(credit), 0) INTO difference
      FROM journal_lines WHERE entry_id = target;
    IF difference <> 0 THEN
      RAISE EXCEPTION 'journal entry % is not balanced (difference %)', target, difference USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER journal_lines_balanced
  AFTER INSERT OR UPDATE OR DELETE ON journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_journal_balanced();

-- #10: a line's unit belongs to its item.
CREATE OR REPLACE FUNCTION assert_unit_matches_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM item_units WHERE id = NEW.unit_id AND item_id = NEW.item_id) THEN
    RAISE EXCEPTION 'unit % does not belong to item %', NEW.unit_id, NEW.item_id USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER sale_lines_unit_item
  AFTER INSERT OR UPDATE OF item_id, unit_id ON sale_lines
  FOR EACH ROW EXECUTE FUNCTION assert_unit_matches_item();
CREATE TRIGGER purchase_lines_unit_item
  AFTER INSERT OR UPDATE OF item_id, unit_id ON purchase_lines
  FOR EACH ROW EXECUTE FUNCTION assert_unit_matches_item();
CREATE TRIGGER sales_return_lines_unit_item
  AFTER INSERT OR UPDATE OF item_id, unit_id ON sales_return_lines
  FOR EACH ROW EXECUTE FUNCTION assert_unit_matches_item();
CREATE TRIGGER purchase_return_lines_unit_item
  AFTER INSERT OR UPDATE OF item_id, unit_id ON purchase_return_lines
  FOR EACH ROW EXECUTE FUNCTION assert_unit_matches_item();
CREATE TRIGGER loan_lines_unit_item
  AFTER INSERT OR UPDATE OF item_id, unit_id ON loan_lines
  FOR EACH ROW EXECUTE FUNCTION assert_unit_matches_item();
CREATE TRIGGER stock_adjustments_unit_item
  AFTER INSERT OR UPDATE OF item_id, unit_id ON stock_adjustments
  FOR EACH ROW EXECUTE FUNCTION assert_unit_matches_item();
CREATE TRIGGER stock_transfer_lines_unit_item
  AFTER INSERT OR UPDATE OF item_id, unit_id ON stock_transfer_lines
  FOR EACH ROW EXECUTE FUNCTION assert_unit_matches_item();
CREATE TRIGGER opening_stock_lines_unit_item
  AFTER INSERT OR UPDATE OF item_id, unit_id ON opening_stock_lines
  FOR EACH ROW EXECUTE FUNCTION assert_unit_matches_item();

CREATE OR REPLACE FUNCTION forbid_unit_item_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'unit % cannot move to another item', OLD.id USING ERRCODE = '23514';
END $$;

CREATE TRIGGER item_units_item_fixed
  BEFORE UPDATE OF item_id ON item_units
  FOR EACH ROW WHEN (OLD.item_id IS DISTINCT FROM NEW.item_id)
  EXECUTE FUNCTION forbid_unit_item_change();

-- #11: a loan has exactly the party its type names.
ALTER TABLE loan_vouchers ADD CONSTRAINT loan_vouchers_party_matches_type CHECK (
  (party_type = 'CUSTOMER' AND customer_id IS NOT NULL AND supplier_id IS NULL)
  OR (party_type = 'SUPPLIER' AND supplier_id IS NOT NULL AND customer_id IS NULL)
);
