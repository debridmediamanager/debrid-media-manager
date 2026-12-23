#!/usr/bin/env bash
# Loads the books catalog into the Book and BookTorrent tables (prisma/migrations/20261219_books, 20261223_books_realdebrid).
#
#   scripts/books/load-books.sh <catalog dir with torrents.tsv and books.tsv> <mysql args...>
#
# The TSVs come from build_catalog.py in the workspace research folder
# (docs/research/annas-archive-debrid-2026-12-19), not from this repository.
#
# Each table is loaded into an empty copy (Book_load, BookTorrent_load), then both are
# swapped in with one RENAME TABLE, which is atomic: searches read the old catalog until
# the swap and the new one after it. No DELETE runs over the live tables, so a reload
# writes only the new rows to the binlog, never the old ones as well. Nothing else is
# touched. Run it against the database DMM reads (check DATABASE_URL first).
set -euo pipefail
dir=$1; shift
for f in torrents.tsv books.tsv; do [ -s "$dir/$f" ] || { echo "missing $dir/$f" >&2; exit 1; }; done
mysql --local-infile=1 "$@" <<SQL
SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;
DROP TABLE IF EXISTS BookTorrent_load, Book_load, BookTorrent_old, Book_old;
CREATE TABLE BookTorrent_load LIKE BookTorrent;
CREATE TABLE Book_load LIKE Book;
-- Add the DOI index on the empty staging table for pre-index installations.
SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='Book_load' AND index_name='Book_title_idx'),
  'DO 0', 'ALTER TABLE Book_load ADD INDEX Book_title_idx (title(160))');
PREPARE add_title_index FROM @ddl;
EXECUTE add_title_index;
DEALLOCATE PREPARE add_title_index;
LOAD DATA LOCAL INFILE '$dir/torrents.tsv' INTO TABLE BookTorrent_load
  CHARACTER SET utf8mb4 FIELDS TERMINATED BY '\t' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES
  (btih, name, collection, cachedTb, cachedPm, cachedAd);
LOAD DATA LOCAL INFILE '$dir/books.tsv' INTO TABLE Book_load
  CHARACTER SET utf8mb4 FIELDS TERMINATED BY '\t' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES
  (btih, path, @member, @memberOffset, size, title, author, year, ext, language, @md5, collection)
  SET member = NULLIF(@member, ''), memberOffset = NULLIF(@memberOffset, ''), md5 = NULLIF(@md5, '');
-- The TSV has no Real-Debrid column: that check is run by hand, so keep what it last saw.
UPDATE BookTorrent_load n JOIN BookTorrent o ON o.btih = n.btih
  SET n.cachedRd = 1 WHERE o.cachedRd = 1;
-- A missing digest leaves a visible book that cannot be saved. Stop before
-- the swap if the source is empty, malformed or from a pre-verification build.
CREATE TEMPORARY TABLE VerifiedBooks (ok INT NOT NULL CHECK (ok = 1));
INSERT INTO VerifiedBooks VALUES (
  EXISTS (SELECT 1 FROM Book_load)
  AND NOT EXISTS (SELECT 1 FROM Book_load
    WHERE size <= 0 OR md5 IS NULL OR md5 NOT REGEXP '^[0-9a-fA-F]{32}$')
);
RENAME TABLE BookTorrent TO BookTorrent_old, BookTorrent_load TO BookTorrent,
             Book TO Book_old, Book_load TO Book;
DROP TABLE BookTorrent_old, Book_old;
SELECT (SELECT COUNT(*) FROM BookTorrent) AS torrents, (SELECT COUNT(*) FROM Book) AS books;
SQL
