#!/usr/bin/env bash
# Loads the books catalog into the Book and BookTorrent tables (prisma/migrations/20261219_books).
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
LOAD DATA LOCAL INFILE '$dir/torrents.tsv' INTO TABLE BookTorrent_load
  CHARACTER SET utf8mb4 FIELDS TERMINATED BY '\t' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES
  (btih, name, collection, cachedTb, cachedPm, cachedAd);
LOAD DATA LOCAL INFILE '$dir/books.tsv' INTO TABLE Book_load
  CHARACTER SET utf8mb4 FIELDS TERMINATED BY '\t' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES
  (btih, path, @member, @memberOffset, size, title, author, year, ext, language, @md5, collection)
  SET member = NULLIF(@member, ''), memberOffset = NULLIF(@memberOffset, ''), md5 = NULLIF(@md5, '');
RENAME TABLE BookTorrent TO BookTorrent_old, BookTorrent_load TO BookTorrent,
             Book TO Book_old, Book_load TO Book;
DROP TABLE BookTorrent_old, Book_old;
SELECT (SELECT COUNT(*) FROM BookTorrent) AS torrents, (SELECT COUNT(*) FROM Book) AS books;
SQL
