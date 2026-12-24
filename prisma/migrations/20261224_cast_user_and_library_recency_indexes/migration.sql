-- Reads that had no index and scanned a whole table: a member's casts across titles (the
-- Stremio catalogs and the manage pages, 2.3 million `Cast` rows a call) and the most recently
-- refreshed library pages (`/api/browse/recent`, the plain Torznab feed). Additive only, online.
-- The code works without them, only slower, so either may go first.
ALTER TABLE `Cast` ADD INDEX `Cast_userId_updatedAt_idx` (`userId`, `updatedAt`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `TorBoxCast` ADD INDEX `TorBoxCast_userId_updatedAt_idx` (`userId`, `updatedAt`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `AllDebridCast` ADD INDEX `AllDebridCast_userId_updatedAt_idx` (`userId`, `updatedAt`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `PremiumizeCast` ADD INDEX `PremiumizeCast_userId_updatedAt_idx` (`userId`, `updatedAt`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `DebridLinkCast` ADD INDEX `DebridLinkCast_userId_updatedAt_idx` (`userId`, `updatedAt`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `EasynewsCast` ADD INDEX `EasynewsCast_userId_updatedAt_idx` (`userId`, `updatedAt`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `OffcloudCast` ADD INDEX `OffcloudCast_userId_updatedAt_idx` (`userId`, `updatedAt`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `Scraped` ADD INDEX `Scraped_updatedAt_idx` (`updatedAt`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `ScrapedTrue` ADD INDEX `ScrapedTrue_updatedAt_idx` (`updatedAt`), ALGORITHM=INPLACE, LOCK=NONE;
