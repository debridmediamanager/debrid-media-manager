#!/usr/bin/env bash
# Loads the books catalog into the Book and BookTorrent tables (prisma/migrations/20261219_books).
#
#   scripts/books/load-books.sh <catalog dir with torrents.tsv and books.tsv> <mysql args...>
#
# The TSVs come from build_catalog.py in the workspace research folder
# (docs/research/annas-archive-debrid-2026-12-19), not from this repository. The load
# replaces both tables' rows in one transaction per table; nothing else is touched.
# Run it against the database DMM reads (check DATABASE_URL first).
set -euo pipefail
dir=$1; shift
for f in torrents.tsv books.tsv; do [ -s "$dir/$f" ] || { echo "missing $dir/$f" >&2; exit 1; }; done
mysql --local-infile=1 "$@" <<SQL
SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;
START TRANSACTION;
DELETE FROM BookTorrent;
LOAD DATA LOCAL INFILE '$dir/torrents.tsv' INTO TABLE BookTorrent
  CHARACTER SET utf8mb4 FIELDS TERMINATED BY '\t' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES
  (btih, name, collection, cachedTb, cachedPm, cachedAd);
COMMIT;
START TRANSACTION;
DELETE FROM Book;
LOAD DATA LOCAL INFILE '$dir/books.tsv' INTO TABLE Book
  CHARACTER SET utf8mb4 FIELDS TERMINATED BY '\t' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES
  (btih, path, @member, @memberOffset, size, title, author, year, ext, language, @md5, collection)
  SET member = NULLIF(@member, ''), memberOffset = NULLIF(@memberOffset, ''), md5 = NULLIF(@md5, '');
COMMIT;
SELECT (SELECT COUNT(*) FROM BookTorrent) AS torrents, (SELECT COUNT(*) FROM Book) AS books;
SQL
