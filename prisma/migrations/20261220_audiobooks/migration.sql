-- Audiobooks from AudiobookBay, one row per post, kept current by abb-scraper's `sync`
-- (a separate table, so a Book/BookTorrent catalog swap never touches it). Additive only.

-- CreateTable
CREATE TABLE `AudioBook` (
    `id` INTEGER NOT NULL,
    `btih` CHAR(40) NOT NULL,
    `title` VARCHAR(1000) NOT NULL,
    `authors` VARCHAR(500) NOT NULL DEFAULT '',
    `narrators` VARCHAR(500) NOT NULL DEFAULT '',
    `format` VARCHAR(64) NOT NULL DEFAULT '',
    `bitrate` VARCHAR(64) NOT NULL DEFAULT '',
    `language` VARCHAR(64) NOT NULL DEFAULT '',
    `published` VARCHAR(32) NOT NULL DEFAULT '',
    `size` BIGINT NOT NULL DEFAULT 0,
    `fileCount` INTEGER NOT NULL DEFAULT 0,
    `isbn13` CHAR(13) NULL,
    `trackers` TEXT NOT NULL,
    `cachedTb` BOOLEAN NOT NULL DEFAULT false,
    `cachedPm` BOOLEAN NOT NULL DEFAULT false,
    `checkedAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

    INDEX `AudioBook_btih_idx`(`btih`),
    FULLTEXT INDEX `ft_audiobook_title_people`(`title`, `authors`, `narrators`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
