-- Reads that had no index and scanned a whole table: every cast of a dead Real-Debrid link
-- (2.3 million `Cast` rows, a second a call), an artist's albums, and AllDebrid casts by the
-- file they play. Additive only, online. The code works without them, only slower.
--
-- Production's MySQL also has `SET PERSIST range_optimizer_max_mem_size = 67108864`: at the
-- default 8 MB a list of more than about 1,450 hashes is looked up by scanning the table.
ALTER TABLE `Cast` ADD INDEX `Cast_link_idx` (`link`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `MusicMetadata` ADD INDEX `MusicMetadata_artistMbid_idx` (`artistMbid`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `AllDebridCast` ADD INDEX `AllDebridCast_magnetId_fileIndex_idx` (`magnetId`, `fileIndex`), ALGORITHM=INPLACE, LOCK=NONE;
