-- Whether Real-Debrid was last seen holding a Books torrent, for the counts on /books.
-- Additive only. Run it before deploying code that reads the column.

-- AlterTable
ALTER TABLE `BookTorrent` ADD COLUMN `cachedRd` BOOLEAN NOT NULL DEFAULT false, ALGORITHM=INSTANT;
