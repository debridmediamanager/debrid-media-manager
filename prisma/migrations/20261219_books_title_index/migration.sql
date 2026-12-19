-- The catalog loader may already have installed this index during a swap.
SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='Book' AND index_name='Book_title_idx'),
  'DO 0', 'ALTER TABLE Book ADD INDEX Book_title_idx (title(160))');
PREPARE add_title_index FROM @ddl;
EXECUTE add_title_index;
DEALLOCATE PREPARE add_title_index;
