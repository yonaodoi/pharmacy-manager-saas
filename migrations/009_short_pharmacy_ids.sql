BEGIN;

CREATE SEQUENCE IF NOT EXISTS pharmacy_tenant_number_seq;

CREATE OR REPLACE FUNCTION pharmacy_tenant_prefix(raw_name text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  cleaned text;
  word text;
  letters text;
  words text[] := ARRAY[]::text[];
  prefix text := '';
  index integer;
BEGIN
  -- Matches the JavaScript prefix derivation for decomposable Latin accents.
  cleaned := translate(
    coalesce(raw_name, ''),
    'ÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝàáâãäåçèéêëìíîïñòóôõöùúûüýÿĀāĂăĄąĆćĈĉĊċČčĎďĒēĔĕĖėĘęĚěĜĝĞğĠġĢģĤĥĨĩĪīĬĭĮįİĴĵĶķĹĺĻļĽľŃńŅņŇňŌōŎŏŐőŔŕŖŗŘřŚśŜŝŞşŠšŢţŤťŨũŪūŬŭŮůŰűŲųŴŵŶŷŸŹźŻżŽžƠơƯưǍǎǏǐǑǒǓǔǕǖǗǘǙǚǛǜǞǟǠǡǦǧǨǩǪǫǬǭǰǴǵǸǹǺǻȀȁȂȃȄȅȆȇȈȉȊȋȌȍȎȏȐȑȒȓȔȕȖȗȘșȚțȞȟȦȧȨȩȪȫȬȭȮȯȰȱȲȳØøſß',
    'AAAAAACEEEEIIIINOOOOOUUUUYAAAAAACEEEEIIIINOOOOOUUUUYYAAAAAACCCCCCCCDDEEEEEEEEEEGGGGGGGGHHIIIIIIIIIJJKKLLLLLLNNNNNNOOOOOORRRRRRSSSSSSSSTTTTUUUUUUUUUUUUWWYYYZZZZZZOOUUAAIIOOUUUUUUUUUUAAAAGGKKOOOOJGGNNAAAAAAEEEEIIIIOOOORRRRUUUUSSTTHHAAEEOOOOOOOOYYOOSS'
  );
  cleaned := upper(replace(replace(cleaned, '''', ''), '’', ''));

  -- Explicit ASCII ranges keep the prefix deterministic regardless of database collation.
  FOR word IN
    SELECT matches[1] FROM regexp_matches(cleaned, '([ABCDEFGHIJKLMNOPQRSTUVWXYZ0-9]+)', 'g') AS matches
  LOOP
    letters := regexp_replace(word, '[^ABCDEFGHIJKLMNOPQRSTUVWXYZ]', '', 'g');
    IF letters <> '' THEN
      words := array_append(words, letters);
    END IF;
  END LOOP;

  IF cardinality(words) = 0 THEN
    RETURN 'PHM';
  END IF;

  FOREACH word IN ARRAY words LOOP
    prefix := prefix || left(word, 1);
  END LOOP;
  prefix := left(prefix, 3);

  IF length(prefix) < 3 THEN
    FOREACH word IN ARRAY words LOOP
      IF length(word) > 1 THEN
        FOR index IN 2..length(word) LOOP
          prefix := prefix || substr(word, index, 1);
          EXIT WHEN length(prefix) >= 3;
        END LOOP;
      END IF;
      EXIT WHEN length(prefix) >= 3;
    END LOOP;
  END IF;

  RETURN left(rpad(prefix, 3, 'X'), 3);
END;
$$;

LOCK TABLE pharmacy_tenants IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  max_number bigint := 0;
  next_number bigint := 0;
  sequence_last bigint := 0;
  sequence_called boolean := false;
  tenant_row record;
BEGIN
  SELECT COALESCE(MAX(substring(pharmacy_id FROM '^[A-Z]{3}-([0-9]{4,})$')::bigint), 0)
  INTO max_number
  FROM pharmacy_tenants
  WHERE pharmacy_id ~ '^[A-Z]{3}-[0-9]{4,}$';

  next_number := max_number;
  FOR tenant_row IN
    SELECT id, name
    FROM pharmacy_tenants
    WHERE pharmacy_id IS NULL OR pharmacy_id !~ '^[A-Z]{3}-[0-9]{4,}$'
    ORDER BY created_at ASC, id ASC
    FOR UPDATE
  LOOP
    next_number := next_number + 1;
    UPDATE pharmacy_tenants
    SET pharmacy_id = pharmacy_tenant_prefix(tenant_row.name) || '-' || lpad(next_number::text, 4, '0')
    WHERE id = tenant_row.id;
  END LOOP;

  -- Keep the global counter moving forward if the migration is ever re-applied.
  SELECT last_value, is_called
  INTO sequence_last, sequence_called
  FROM pharmacy_tenant_number_seq;
  IF sequence_called AND sequence_last > next_number THEN
    next_number := sequence_last;
  END IF;

  IF next_number = 0 THEN
    PERFORM setval('pharmacy_tenant_number_seq', 1, false);
  ELSE
    PERFORM setval('pharmacy_tenant_number_seq', next_number, true);
  END IF;
END;
$$;

ALTER TABLE pharmacy_tenants ALTER COLUMN pharmacy_id DROP DEFAULT;

COMMIT;
