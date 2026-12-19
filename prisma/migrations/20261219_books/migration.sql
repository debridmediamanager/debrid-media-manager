-- Books from Anna's Archive torrents that a debrid service holds cached. Additive only: two new
-- tables. Apply before deploying the code that reads them, then load them with
-- scripts/load-books.sh (LOAD DATA from the catalog built in the research folder).

-- CreateTable
CREATE TABLE `BookTorrent` (
    `btih` CHAR(40) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `collection` VARCHAR(16) NOT NULL,
    `cachedTb` BOOLEAN NOT NULL DEFAULT false,
    `cachedPm` BOOLEAN NOT NULL DEFAULT false,
    `cachedAd` BOOLEAN NOT NULL DEFAULT false,
    `checkedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`btih`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Book` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `btih` CHAR(40) NOT NULL,
    `path` VARCHAR(1024) NOT NULL,
    `member` VARCHAR(8) NULL,
    `memberOffset` BIGINT NULL,
    `size` BIGINT NOT NULL,
    `title` VARCHAR(1000) NOT NULL,
    `author` VARCHAR(500) NOT NULL,
    `year` VARCHAR(16) NOT NULL,
    `ext` VARCHAR(16) NOT NULL,
    `language` VARCHAR(64) NOT NULL,
    `md5` CHAR(32) NULL,
    `collection` VARCHAR(16) NOT NULL,

    INDEX `Book_btih_idx`(`btih`),
    INDEX `Book_md5_idx`(`md5`),
    FULLTEXT INDEX `ft_book_title_author`(`title`, `author`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
