-- Spotnet spots served by DMM's own Newznab API (prefix `sp`). Additive only: one new table.
-- Apply before deploying the code that reads and writes it.

-- CreateTable
CREATE TABLE `UsenetSpot` (
    `messageId` VARCHAR(191) NOT NULL,
    `postedAt` DATETIME(3) NOT NULL,
    `title` VARCHAR(512) NOT NULL,
    `size` BIGINT NOT NULL,
    `kind` VARCHAR(8) NOT NULL,
    `category` VARCHAR(8) NOT NULL,
    `imdbId` VARCHAR(16) NULL,
    `season` INTEGER NULL,
    `episode` INTEGER NULL,
    `episodeEnd` INTEGER NULL,
    `nzbSegments` JSON NOT NULL,
    `spotterKey` VARCHAR(400) NOT NULL,
    `identifiedBy` VARCHAR(16) NULL,
    `identifiedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `UsenetSpot_imdbId_season_episode_idx`(`imdbId`, `season`, `episode`),
    INDEX `UsenetSpot_postedAt_idx`(`postedAt`),
    INDEX `UsenetSpot_spotterKey_idx`(`spotterKey`(64)),
    INDEX `UsenetSpot_identifiedAt_idx`(`identifiedAt`),
    PRIMARY KEY (`messageId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
